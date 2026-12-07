// MSP++ Windows Hello: a small Node-API addon over Windows' KeyCredentialManager.
//
// Windows Hello keeps an RSA key per credential name in the PC's TPM (or in
// software where there is no TPM) and only uses it after face, fingerprint or
// PIN. This addon can:
//   isSupported()                       -> Promise<boolean>
//   sign(name, challenge, create)       -> Promise<{ status, signature? }>
//   remove(name)                        -> Promise<void>
// sign() opens the credential (creating it first when `create` is true and it
// doesn't exist yet) and signs `challenge`. `status` is the KeyCredentialStatus
// name ("Success", "UserCanceled", "NotFound", ...).
//
// Each call runs on a libuv worker thread, so the app stays responsive while
// the Windows Hello prompt is up. The prompt is its own window and can open
// behind MSP++, so while a prompt may be showing a helper thread brings it to
// the front.
//
// It also drives Windows' own passkey API (webauthn.dll) for FIDO2 security
// keys such as a YubiKey, using the key's hmac-secret feature to get a secret
// that only that key (and its PIN) can recreate:
//   passkeyInfo()                       -> Promise<{ status, apiVersion }>
//   passkeyCreate({ rpId, userId, userName, challenge, exclude, hwnd })
//                                       -> Promise<{ status, hresult, credentialId, hmacSecret }>
//   passkeyGet({ rpId, challenge, credentials: [{ id, salt }], hwnd })
//                                       -> Promise<{ status, hresult, credentialId, secret }>
// The key's PIN (user verification) is always required. webauthn.dll is loaded
// at run time, so Windows versions without it still load this addon (Hello works).
//
// Uses only the Node-API C interface, so one build works with every Electron
// that has the same Node-API version.

#define NAPI_VERSION 8
#include <node_api.h>

#include <windows.h>

#include <atomic>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

// Microsoft's own webauthn.h (MIT), kept beside this file so the build doesn't
// depend on which Windows SDK is installed.
#include "webauthn.h"

#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Security.Credentials.h>
#include <winrt/Windows.Security.Cryptography.h>
#include <winrt/Windows.Storage.Streams.h>

using winrt::Windows::Security::Credentials::KeyCredentialCreationOption;
using winrt::Windows::Security::Credentials::KeyCredentialManager;
using winrt::Windows::Security::Credentials::KeyCredentialStatus;
using winrt::Windows::Security::Cryptography::CryptographicBuffer;

namespace {

enum class Op { Check, Sign, Remove, PasskeyInfo, PasskeyCreate, PasskeyGet };

struct Work {
  napi_async_work work = nullptr;
  napi_deferred deferred = nullptr;
  Op op = Op::Check;
  std::wstring name;
  std::vector<uint8_t> challenge;
  bool create = false;
  // Results, filled on the worker thread.
  bool supported = false;
  std::string status;
  std::vector<uint8_t> signature;
  std::string error;
  // Passkey inputs.
  std::wstring rpId;
  std::wstring userName;
  std::vector<uint8_t> userId;
  std::vector<std::vector<uint8_t>> credIds;  // create: credentials to exclude; get: the allowed ones
  std::vector<std::vector<uint8_t>> salts;    // get: one per credIds entry
  uintptr_t hwnd = 0;
  // Passkey results.
  DWORD apiVersion = 0;
  HRESULT hresult = S_OK;
  std::string errorName;
  std::vector<uint8_t> credentialId;
  std::vector<uint8_t> secret;
  bool hmacConfirmed = false;
};

const char* StatusName(KeyCredentialStatus s) {
  switch (s) {
    case KeyCredentialStatus::Success: return "Success";
    case KeyCredentialStatus::UnknownError: return "UnknownError";
    case KeyCredentialStatus::NotFound: return "NotFound";
    case KeyCredentialStatus::UserCanceled: return "UserCanceled";
    case KeyCredentialStatus::UserPrefersPassword: return "UserPrefersPassword";
    case KeyCredentialStatus::CredentialAlreadyExists: return "CredentialAlreadyExists";
    case KeyCredentialStatus::SecurityDeviceLocked: return "SecurityDeviceLocked";
    default: return "UnknownError";
  }
}

// Brings the Windows Hello prompt ("Credential Dialog Xaml Host") forward each
// time a new one appears, until told to stop. Enabling shows two prompts
// (create, then sign), so it keeps watching.
void FocusPrompts(std::atomic<bool>* stop) {
  HWND last = nullptr;
  for (int i = 0; i < 3000 && !stop->load(); i++) {  // at most 5 minutes
    HWND h = FindWindowW(L"Credential Dialog Xaml Host", nullptr);
    if (h && h != last) {
      SetForegroundWindow(h);
      last = h;
    } else if (!h) {
      last = nullptr;
    }
    Sleep(100);
  }
}

// ---------- Passkeys (webauthn.dll) ----------

// webauthn.dll's functions, looked up at run time.
struct WebAuthnApi {
  bool loaded = false;
  decltype(&WebAuthNGetApiVersionNumber) getApiVersion = nullptr;
  decltype(&WebAuthNAuthenticatorMakeCredential) makeCredential = nullptr;
  decltype(&WebAuthNAuthenticatorGetAssertion) getAssertion = nullptr;
  decltype(&WebAuthNFreeCredentialAttestation) freeAttestation = nullptr;
  decltype(&WebAuthNFreeAssertion) freeAssertion = nullptr;
  decltype(&WebAuthNGetErrorName) getErrorName = nullptr;
};

WebAuthnApi LoadWebAuthn() {
  WebAuthnApi a;
  HMODULE dll = LoadLibraryExW(L"webauthn.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (!dll) return a;
  a.getApiVersion = reinterpret_cast<decltype(a.getApiVersion)>(GetProcAddress(dll, "WebAuthNGetApiVersionNumber"));
  a.makeCredential = reinterpret_cast<decltype(a.makeCredential)>(GetProcAddress(dll, "WebAuthNAuthenticatorMakeCredential"));
  a.getAssertion = reinterpret_cast<decltype(a.getAssertion)>(GetProcAddress(dll, "WebAuthNAuthenticatorGetAssertion"));
  a.freeAttestation = reinterpret_cast<decltype(a.freeAttestation)>(GetProcAddress(dll, "WebAuthNFreeCredentialAttestation"));
  a.freeAssertion = reinterpret_cast<decltype(a.freeAssertion)>(GetProcAddress(dll, "WebAuthNFreeAssertion"));
  a.getErrorName = reinterpret_cast<decltype(a.getErrorName)>(GetProcAddress(dll, "WebAuthNGetErrorName"));
  a.loaded = a.getApiVersion && a.makeCredential && a.getAssertion && a.freeAttestation && a.freeAssertion;
  return a;
}

const WebAuthnApi& WebAuthn() {
  static const WebAuthnApi api = LoadWebAuthn();
  return api;
}

const char* PasskeyStatus(HRESULT hr) {
  if (hr == S_OK) return "Success";
  if (hr == NTE_USER_CANCELLED || hr == HRESULT_FROM_WIN32(ERROR_CANCELLED) || hr == HRESULT_FROM_WIN32(ERROR_TIMEOUT)) return "Cancelled";
  if (hr == NTE_NOT_FOUND) return "NotFound";
  if (hr == NTE_NOT_SUPPORTED) return "NotSupported";
  if (hr == NTE_EXISTS) return "AlreadyRegistered";
  return "Failed";
}

void Base64Url(const std::vector<uint8_t>& in, std::string* out) {
  static const char* kAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  size_t i = 0;
  while (i + 2 < in.size()) {
    uint32_t v = (in[i] << 16) | (in[i + 1] << 8) | in[i + 2];
    out->push_back(kAlphabet[(v >> 18) & 63]);
    out->push_back(kAlphabet[(v >> 12) & 63]);
    out->push_back(kAlphabet[(v >> 6) & 63]);
    out->push_back(kAlphabet[v & 63]);
    i += 3;
  }
  if (i + 1 == in.size()) {
    uint32_t v = in[i] << 16;
    out->push_back(kAlphabet[(v >> 18) & 63]);
    out->push_back(kAlphabet[(v >> 12) & 63]);
  } else if (i + 2 == in.size()) {
    uint32_t v = (in[i] << 16) | (in[i + 1] << 8);
    out->push_back(kAlphabet[(v >> 18) & 63]);
    out->push_back(kAlphabet[(v >> 12) & 63]);
    out->push_back(kAlphabet[(v >> 6) & 63]);
  }
}

// The client data Windows signs over. The origin is only a label here: this is
// a native caller, so no web page is involved.
std::string ClientDataJson(const char* type, const std::vector<uint8_t>& challenge) {
  std::string c;
  Base64Url(challenge, &c);
  return std::string("{\"type\":\"") + type + "\",\"challenge\":\"" + c +
         "\",\"origin\":\"https://msp-plusplus.local\",\"crossOrigin\":false}";
}

HWND ParentWindow(uintptr_t h) {
  HWND w = reinterpret_cast<HWND>(h);
  if (w && IsWindow(w)) return w;
  w = GetForegroundWindow();
  if (w) return w;
  return GetDesktopWindow();
}

void FillError(Work* w, HRESULT hr) {
  w->hresult = hr;
  w->status = PasskeyStatus(hr);
  const WebAuthnApi& api = WebAuthn();
  if (api.getErrorName) {
    PCWSTR name = api.getErrorName(hr);
    if (name) {
      int n = WideCharToMultiByte(CP_UTF8, 0, name, -1, nullptr, 0, nullptr, nullptr);
      if (n > 1) {
        w->errorName.assign(static_cast<size_t>(n), '\0');
        WideCharToMultiByte(CP_UTF8, 0, name, -1, &w->errorName[0], n, nullptr, nullptr);
        w->errorName.resize(static_cast<size_t>(n - 1));
      }
    }
  }
}

// Makes a credential on a security key with hmac-secret on and the PIN required.
void RunPasskeyCreate(Work* w) {
  const WebAuthnApi& api = WebAuthn();
  if (!api.loaded) { w->status = "Unavailable"; return; }
  std::string clientData = ClientDataJson("webauthn.create", w->challenge);

  WEBAUTHN_RP_ENTITY_INFORMATION rp = {};
  rp.dwVersion = WEBAUTHN_RP_ENTITY_INFORMATION_CURRENT_VERSION;
  rp.pwszId = w->rpId.c_str();
  rp.pwszName = L"MSP++ Password Vault";

  WEBAUTHN_USER_ENTITY_INFORMATION user = {};
  user.dwVersion = WEBAUTHN_USER_ENTITY_INFORMATION_CURRENT_VERSION;
  user.cbId = static_cast<DWORD>(w->userId.size());
  user.pbId = w->userId.data();
  user.pwszName = w->userName.c_str();
  user.pwszDisplayName = w->userName.c_str();

  WEBAUTHN_COSE_CREDENTIAL_PARAMETER params[2] = {};
  params[0].dwVersion = WEBAUTHN_COSE_CREDENTIAL_PARAMETER_CURRENT_VERSION;
  params[0].pwszCredentialType = WEBAUTHN_CREDENTIAL_TYPE_PUBLIC_KEY;
  params[0].lAlg = WEBAUTHN_COSE_ALGORITHM_ECDSA_P256_WITH_SHA256;
  params[1].dwVersion = WEBAUTHN_COSE_CREDENTIAL_PARAMETER_CURRENT_VERSION;
  params[1].pwszCredentialType = WEBAUTHN_CREDENTIAL_TYPE_PUBLIC_KEY;
  params[1].lAlg = WEBAUTHN_COSE_ALGORITHM_RSASSA_PKCS1_V1_5_WITH_SHA256;
  WEBAUTHN_COSE_CREDENTIAL_PARAMETERS paramList = {2, params};

  WEBAUTHN_CLIENT_DATA cd = {};
  cd.dwVersion = WEBAUTHN_CLIENT_DATA_CURRENT_VERSION;
  cd.cbClientDataJSON = static_cast<DWORD>(clientData.size());
  cd.pbClientDataJSON = reinterpret_cast<PBYTE>(&clientData[0]);
  cd.pwszHashAlgId = WEBAUTHN_HASH_ALGORITHM_SHA_256;

  // Credentials this key already has for us: Windows refuses to add another.
  std::vector<WEBAUTHN_CREDENTIAL> exclude(w->credIds.size());
  for (size_t i = 0; i < w->credIds.size(); i++) {
    exclude[i].dwVersion = WEBAUTHN_CREDENTIAL_CURRENT_VERSION;
    exclude[i].cbId = static_cast<DWORD>(w->credIds[i].size());
    exclude[i].pbId = w->credIds[i].data();
    exclude[i].pwszCredentialType = WEBAUTHN_CREDENTIAL_TYPE_PUBLIC_KEY;
  }

  BOOL hmacSecret = TRUE;
  WEBAUTHN_EXTENSION ext = {};
  ext.pwszExtensionIdentifier = WEBAUTHN_EXTENSIONS_IDENTIFIER_HMAC_SECRET;
  ext.cbExtension = sizeof(BOOL);
  ext.pvExtension = &hmacSecret;

  WEBAUTHN_AUTHENTICATOR_MAKE_CREDENTIAL_OPTIONS opts = {};
  opts.dwVersion = WEBAUTHN_AUTHENTICATOR_MAKE_CREDENTIAL_OPTIONS_VERSION_1;
  opts.dwTimeoutMilliseconds = 120000;
  opts.CredentialList.cCredentials = static_cast<DWORD>(exclude.size());
  opts.CredentialList.pCredentials = exclude.empty() ? nullptr : exclude.data();
  opts.Extensions.cExtensions = 1;
  opts.Extensions.pExtensions = &ext;
  opts.dwAuthenticatorAttachment = WEBAUTHN_AUTHENTICATOR_ATTACHMENT_CROSS_PLATFORM;
  opts.bRequireResidentKey = FALSE;
  opts.dwUserVerificationRequirement = WEBAUTHN_USER_VERIFICATION_REQUIREMENT_REQUIRED;
  opts.dwAttestationConveyancePreference = WEBAUTHN_ATTESTATION_CONVEYANCE_PREFERENCE_NONE;

  PWEBAUTHN_CREDENTIAL_ATTESTATION att = nullptr;
  HRESULT hr = api.makeCredential(ParentWindow(w->hwnd), &rp, &user, &paramList, &cd, &opts, &att);
  if (hr != S_OK || !att) {
    FillError(w, hr == S_OK ? E_FAIL : hr);
    return;
  }
  if (att->pbCredentialId && att->cbCredentialId) {
    w->credentialId.assign(att->pbCredentialId, att->pbCredentialId + att->cbCredentialId);
  }
  if (att->dwVersion >= WEBAUTHN_CREDENTIAL_ATTESTATION_VERSION_5 && att->bPrfEnabled) w->hmacConfirmed = true;
  if (att->dwVersion >= WEBAUTHN_CREDENTIAL_ATTESTATION_VERSION_2 && att->Extensions.pExtensions) {
    for (DWORD i = 0; i < att->Extensions.cExtensions; i++) {
      const WEBAUTHN_EXTENSION& e = att->Extensions.pExtensions[i];
      if (e.pwszExtensionIdentifier && wcscmp(e.pwszExtensionIdentifier, WEBAUTHN_EXTENSIONS_IDENTIFIER_HMAC_SECRET) == 0 &&
          e.pvExtension && e.cbExtension >= sizeof(BOOL) && *static_cast<BOOL*>(e.pvExtension)) {
        w->hmacConfirmed = true;
      }
    }
  }
  api.freeAttestation(att);
  if (w->credentialId.empty()) {
    w->status = "Failed";
    return;
  }
  w->status = "Success";
}

// Asks a security key (any of the allowed credentials) for its hmac-secret
// output over the given salt, with the PIN required.
void RunPasskeyGet(Work* w) {
  const WebAuthnApi& api = WebAuthn();
  if (!api.loaded) { w->status = "Unavailable"; return; }
  if (api.getApiVersion() < WEBAUTHN_API_VERSION_4) { w->status = "NotSupported"; return; }
  std::string clientData = ClientDataJson("webauthn.get", w->challenge);

  WEBAUTHN_CLIENT_DATA cd = {};
  cd.dwVersion = WEBAUTHN_CLIENT_DATA_CURRENT_VERSION;
  cd.cbClientDataJSON = static_cast<DWORD>(clientData.size());
  cd.pbClientDataJSON = reinterpret_cast<PBYTE>(&clientData[0]);
  cd.pwszHashAlgId = WEBAUTHN_HASH_ALGORITHM_SHA_256;

  size_t n = w->credIds.size();
  std::vector<WEBAUTHN_CREDENTIAL_EX> creds(n);
  std::vector<PWEBAUTHN_CREDENTIAL_EX> credPtrs(n);
  std::vector<WEBAUTHN_HMAC_SECRET_SALT> saltStructs(n);
  std::vector<WEBAUTHN_CRED_WITH_HMAC_SECRET_SALT> perCred(n);
  for (size_t i = 0; i < n; i++) {
    creds[i].dwVersion = WEBAUTHN_CREDENTIAL_EX_CURRENT_VERSION;
    creds[i].cbId = static_cast<DWORD>(w->credIds[i].size());
    creds[i].pbId = w->credIds[i].data();
    creds[i].pwszCredentialType = WEBAUTHN_CREDENTIAL_TYPE_PUBLIC_KEY;
    creds[i].dwTransports = 0;
    credPtrs[i] = &creds[i];
    saltStructs[i].cbFirst = static_cast<DWORD>(w->salts[i].size());
    saltStructs[i].pbFirst = w->salts[i].data();
    saltStructs[i].cbSecond = 0;
    saltStructs[i].pbSecond = nullptr;
    perCred[i].cbCredID = creds[i].cbId;
    perCred[i].pbCredID = creds[i].pbId;
    perCred[i].pHmacSecretSalt = &saltStructs[i];
  }
  WEBAUTHN_CREDENTIAL_LIST allow = {};
  allow.cCredentials = static_cast<DWORD>(n);
  allow.ppCredentials = credPtrs.data();

  WEBAUTHN_HMAC_SECRET_SALT_VALUES saltValues = {};
  saltValues.pGlobalHmacSalt = nullptr;
  saltValues.cCredWithHmacSecretSaltList = static_cast<DWORD>(n);
  saltValues.pCredWithHmacSecretSaltList = perCred.data();

  WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS opts = {};
  opts.dwVersion = WEBAUTHN_AUTHENTICATOR_GET_ASSERTION_OPTIONS_VERSION_6;
  opts.dwTimeoutMilliseconds = 120000;
  opts.dwUserVerificationRequirement = WEBAUTHN_USER_VERIFICATION_REQUIREMENT_REQUIRED;
  opts.pAllowCredentialList = &allow;
  opts.pHmacSecretSaltValues = &saltValues;

  PWEBAUTHN_ASSERTION assertion = nullptr;
  HRESULT hr = api.getAssertion(ParentWindow(w->hwnd), w->rpId.c_str(), &cd, &opts, &assertion);
  if (hr != S_OK || !assertion) {
    FillError(w, hr == S_OK ? E_FAIL : hr);
    return;
  }
  if (assertion->Credential.pbId && assertion->Credential.cbId) {
    w->credentialId.assign(assertion->Credential.pbId, assertion->Credential.pbId + assertion->Credential.cbId);
  }
  bool haveSecret = false;
  if (assertion->dwVersion >= WEBAUTHN_ASSERTION_VERSION_3 && assertion->pHmacSecret &&
      assertion->pHmacSecret->pbFirst && assertion->pHmacSecret->cbFirst == WEBAUTHN_CTAP_ONE_HMAC_SECRET_LENGTH) {
    w->secret.assign(assertion->pHmacSecret->pbFirst, assertion->pHmacSecret->pbFirst + assertion->pHmacSecret->cbFirst);
    SecureZeroMemory(assertion->pHmacSecret->pbFirst, assertion->pHmacSecret->cbFirst);
    haveSecret = true;
  }
  api.freeAssertion(assertion);
  w->status = haveSecret ? "Success" : "NoSecret";
}

void Execute(napi_env /*env*/, void* data) {
  Work* w = static_cast<Work*>(data);
  try {
    winrt::init_apartment(winrt::apartment_type::multi_threaded);
  } catch (...) {
    // This worker thread already has COM set up; that's fine.
  }
  try {
    switch (w->op) {
      case Op::PasskeyInfo: {
        const WebAuthnApi& api = WebAuthn();
        w->apiVersion = api.loaded ? api.getApiVersion() : 0;
        w->status = api.loaded ? "Success" : "Unavailable";
        break;
      }
      case Op::PasskeyCreate:
        RunPasskeyCreate(w);
        break;
      case Op::PasskeyGet:
        RunPasskeyGet(w);
        break;
      case Op::Check: {
        w->supported = KeyCredentialManager::IsSupportedAsync().get();
        w->status = "Success";
        break;
      }
      case Op::Remove: {
        try {
          KeyCredentialManager::DeleteAsync(winrt::hstring(w->name)).get();
        } catch (...) {
          // Already gone: nothing to do.
        }
        w->status = "Success";
        break;
      }
      case Op::Sign: {
        std::atomic<bool> stop{false};
        std::thread focus(FocusPrompts, &stop);
        try {
          auto res = KeyCredentialManager::OpenAsync(winrt::hstring(w->name)).get();
          if (res.Status() == KeyCredentialStatus::NotFound && w->create) {
            res = KeyCredentialManager::RequestCreateAsync(
                winrt::hstring(w->name), KeyCredentialCreationOption::ReplaceExisting).get();
          }
          if (res.Status() != KeyCredentialStatus::Success) {
            w->status = StatusName(res.Status());
          } else {
            auto buf = CryptographicBuffer::CreateFromByteArray(
                winrt::array_view<const uint8_t>(w->challenge.data(),
                                                 static_cast<uint32_t>(w->challenge.size())));
            auto op = res.Credential().RequestSignAsync(buf).get();
            w->status = StatusName(op.Status());
            if (op.Status() == KeyCredentialStatus::Success) {
              winrt::com_array<uint8_t> out;
              CryptographicBuffer::CopyToByteArray(op.Result(), out);
              w->signature.assign(out.begin(), out.end());
              std::fill(out.begin(), out.end(), static_cast<uint8_t>(0));
            }
          }
        } catch (...) {
          stop = true;
          focus.join();
          throw;
        }
        stop = true;
        focus.join();
        break;
      }
    }
  } catch (winrt::hresult_error const& e) {
    w->error = winrt::to_string(e.message());
    if (w->error.empty()) w->error = "Windows error";
  } catch (std::exception const& e) {
    w->error = e.what();
  } catch (...) {
    w->error = "Unknown error";
  }
}

void Complete(napi_env env, napi_status /*status*/, void* data) {
  Work* w = static_cast<Work*>(data);
  if (!w->error.empty()) {
    napi_value msg, err;
    napi_create_string_utf8(env, w->error.c_str(), w->error.size(), &msg);
    napi_create_error(env, nullptr, msg, &err);
    napi_reject_deferred(env, w->deferred, err);
  } else if (w->op == Op::Check) {
    napi_value v;
    napi_get_boolean(env, w->supported, &v);
    napi_resolve_deferred(env, w->deferred, v);
  } else if (w->op == Op::Remove) {
    napi_value v;
    napi_get_undefined(env, &v);
    napi_resolve_deferred(env, w->deferred, v);
  } else if (w->op == Op::PasskeyInfo || w->op == Op::PasskeyCreate || w->op == Op::PasskeyGet) {
    napi_value obj, st, num;
    napi_create_object(env, &obj);
    napi_create_string_utf8(env, w->status.c_str(), w->status.size(), &st);
    napi_set_named_property(env, obj, "status", st);
    if (w->op == Op::PasskeyInfo) {
      napi_create_uint32(env, w->apiVersion, &num);
      napi_set_named_property(env, obj, "apiVersion", num);
    } else {
      napi_create_int64(env, static_cast<int64_t>(static_cast<uint32_t>(w->hresult)), &num);
      napi_set_named_property(env, obj, "hresult", num);
      if (!w->errorName.empty()) {
        napi_value en;
        napi_create_string_utf8(env, w->errorName.c_str(), w->errorName.size(), &en);
        napi_set_named_property(env, obj, "errorName", en);
      }
      if (!w->credentialId.empty()) {
        napi_value buf;
        void* dest = nullptr;
        napi_create_buffer_copy(env, w->credentialId.size(), w->credentialId.data(), &dest, &buf);
        napi_set_named_property(env, obj, "credentialId", buf);
      }
      if (w->op == Op::PasskeyCreate) {
        napi_value b;
        napi_get_boolean(env, w->hmacConfirmed, &b);
        napi_set_named_property(env, obj, "hmacSecret", b);
      }
      if (!w->secret.empty()) {
        napi_value buf;
        void* dest = nullptr;
        napi_create_buffer_copy(env, w->secret.size(), w->secret.data(), &dest, &buf);
        napi_set_named_property(env, obj, "secret", buf);
        std::fill(w->secret.begin(), w->secret.end(), static_cast<uint8_t>(0));
      }
    }
    napi_resolve_deferred(env, w->deferred, obj);
  } else {
    napi_value obj, st;
    napi_create_object(env, &obj);
    napi_create_string_utf8(env, w->status.c_str(), w->status.size(), &st);
    napi_set_named_property(env, obj, "status", st);
    if (!w->signature.empty()) {
      napi_value buf;
      void* dest = nullptr;
      napi_create_buffer_copy(env, w->signature.size(), w->signature.data(), &dest, &buf);
      napi_set_named_property(env, obj, "signature", buf);
      std::fill(w->signature.begin(), w->signature.end(), static_cast<uint8_t>(0));
    }
    napi_resolve_deferred(env, w->deferred, obj);
  }
  napi_delete_async_work(env, w->work);
  if (!w->challenge.empty()) std::fill(w->challenge.begin(), w->challenge.end(), static_cast<uint8_t>(0));
  delete w;
}

napi_value Throw(napi_env env, const char* message) {
  napi_throw_type_error(env, nullptr, message);
  return nullptr;
}

bool ReadName(napi_env env, napi_value v, std::wstring* out) {
  napi_valuetype t;
  if (napi_typeof(env, v, &t) != napi_ok || t != napi_string) return false;
  size_t len = 0;
  if (napi_get_value_string_utf16(env, v, nullptr, 0, &len) != napi_ok) return false;
  if (len == 0 || len > 200) return false;
  std::u16string s(len, u'\0');
  napi_get_value_string_utf16(env, v, &s[0], len + 1, &len);
  out->assign(s.begin(), s.end());
  return true;
}

napi_value Queue(napi_env env, Work* w) {
  napi_value promise, resource_name;
  napi_create_promise(env, &w->deferred, &promise);
  napi_create_string_utf8(env, "msp-windows-hello", NAPI_AUTO_LENGTH, &resource_name);
  napi_create_async_work(env, nullptr, resource_name, Execute, Complete, w, &w->work);
  napi_queue_async_work(env, w->work);
  return promise;
}

napi_value IsSupported(napi_env env, napi_callback_info /*info*/) {
  Work* w = new Work();
  w->op = Op::Check;
  return Queue(env, w);
}

napi_value Sign(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 2) return Throw(env, "sign(name, challenge, create) needs a name and a challenge");
  std::wstring name;
  if (!ReadName(env, argv[0], &name)) return Throw(env, "name must be a string of 1-200 characters");
  bool isBuffer = false;
  napi_is_buffer(env, argv[1], &isBuffer);
  if (!isBuffer) return Throw(env, "challenge must be a Buffer");
  void* bytes = nullptr;
  size_t len = 0;
  napi_get_buffer_info(env, argv[1], &bytes, &len);
  if (len < 16 || len > 1024) return Throw(env, "challenge must be 16-1024 bytes");
  bool create = false;
  if (argc >= 3) napi_get_value_bool(env, argv[2], &create);

  Work* w = new Work();
  w->op = Op::Sign;
  w->name = name;
  w->challenge.assign(static_cast<uint8_t*>(bytes), static_cast<uint8_t*>(bytes) + len);
  w->create = create;
  return Queue(env, w);
}

napi_value Remove(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::wstring name;
  if (argc < 1 || !ReadName(env, argv[0], &name)) return Throw(env, "name must be a string of 1-200 characters");
  Work* w = new Work();
  w->op = Op::Remove;
  w->name = name;
  return Queue(env, w);
}


bool ReadBuffer(napi_env env, napi_value v, std::vector<uint8_t>* out, size_t minLen, size_t maxLen) {
  bool isBuffer = false;
  if (napi_is_buffer(env, v, &isBuffer) != napi_ok || !isBuffer) return false;
  void* bytes = nullptr;
  size_t len = 0;
  if (napi_get_buffer_info(env, v, &bytes, &len) != napi_ok) return false;
  if (len < minLen || len > maxLen) return false;
  out->assign(static_cast<uint8_t*>(bytes), static_cast<uint8_t*>(bytes) + len);
  return true;
}

bool GetProp(napi_env env, napi_value obj, const char* key, napi_value* out) {
  bool has = false;
  if (napi_has_named_property(env, obj, key, &has) != napi_ok || !has) return false;
  return napi_get_named_property(env, obj, key, out) == napi_ok;
}

bool ReadBufferProp(napi_env env, napi_value obj, const char* key, std::vector<uint8_t>* out, size_t minLen, size_t maxLen) {
  napi_value v;
  return GetProp(env, obj, key, &v) && ReadBuffer(env, v, out, minLen, maxLen);
}

bool ReadStringProp(napi_env env, napi_value obj, const char* key, std::wstring* out) {
  napi_value v;
  return GetProp(env, obj, key, &v) && ReadName(env, v, out);
}

// Optional parent window: the HWND as a Buffer (BrowserWindow.getNativeWindowHandle()).
void ReadHwndProp(napi_env env, napi_value obj, uintptr_t* out) {
  napi_value v;
  std::vector<uint8_t> raw;
  if (!GetProp(env, obj, "hwnd", &v) || !ReadBuffer(env, v, &raw, 4, 8)) return;
  uintptr_t h = 0;
  std::memcpy(&h, raw.data(), raw.size() < sizeof(h) ? raw.size() : sizeof(h));
  *out = h;
}

napi_value PasskeyInfo(napi_env env, napi_callback_info /*info*/) {
  Work* w = new Work();
  w->op = Op::PasskeyInfo;
  return Queue(env, w);
}

napi_value PasskeyCreate(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  napi_valuetype t;
  if (argc < 1 || napi_typeof(env, argv[0], &t) != napi_ok || t != napi_object) return Throw(env, "passkeyCreate(options) needs an options object");
  Work* w = new Work();
  w->op = Op::PasskeyCreate;
  if (!ReadStringProp(env, argv[0], "rpId", &w->rpId) ||
      !ReadStringProp(env, argv[0], "userName", &w->userName) ||
      !ReadBufferProp(env, argv[0], "userId", &w->userId, 8, 64) ||
      !ReadBufferProp(env, argv[0], "challenge", &w->challenge, 16, 64)) {
    delete w;
    return Throw(env, "passkeyCreate needs rpId, userName, userId (8-64 bytes) and challenge (16-64 bytes)");
  }
  ReadHwndProp(env, argv[0], &w->hwnd);
  napi_value list;
  if (GetProp(env, argv[0], "exclude", &list)) {
    bool isArray = false;
    uint32_t len = 0;
    if (napi_is_array(env, list, &isArray) != napi_ok || !isArray || napi_get_array_length(env, list, &len) != napi_ok || len > 32) {
      delete w;
      return Throw(env, "exclude must be an array of up to 32 Buffers");
    }
    for (uint32_t i = 0; i < len; i++) {
      napi_value el;
      std::vector<uint8_t> id;
      if (napi_get_element(env, list, i, &el) != napi_ok || !ReadBuffer(env, el, &id, 16, 1024)) {
        delete w;
        return Throw(env, "exclude entries must be Buffers of 16-1024 bytes");
      }
      w->credIds.push_back(std::move(id));
    }
  }
  return Queue(env, w);
}

napi_value PasskeyGet(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  napi_valuetype t;
  if (argc < 1 || napi_typeof(env, argv[0], &t) != napi_ok || t != napi_object) return Throw(env, "passkeyGet(options) needs an options object");
  Work* w = new Work();
  w->op = Op::PasskeyGet;
  if (!ReadStringProp(env, argv[0], "rpId", &w->rpId) ||
      !ReadBufferProp(env, argv[0], "challenge", &w->challenge, 16, 64)) {
    delete w;
    return Throw(env, "passkeyGet needs rpId and challenge (16-64 bytes)");
  }
  ReadHwndProp(env, argv[0], &w->hwnd);
  napi_value list;
  bool isArray = false;
  uint32_t len = 0;
  if (!GetProp(env, argv[0], "credentials", &list) || napi_is_array(env, list, &isArray) != napi_ok || !isArray ||
      napi_get_array_length(env, list, &len) != napi_ok || len < 1 || len > 32) {
    delete w;
    return Throw(env, "credentials must be an array of 1-32 { id, salt } objects");
  }
  for (uint32_t i = 0; i < len; i++) {
    napi_value el;
    std::vector<uint8_t> id, salt;
    if (napi_get_element(env, list, i, &el) != napi_ok ||
        !ReadBufferProp(env, el, "id", &id, 16, 1024) ||
        !ReadBufferProp(env, el, "salt", &salt, 16, 64)) {
      delete w;
      return Throw(env, "each credential needs id (16-1024 bytes) and salt (16-64 bytes)");
    }
    w->credIds.push_back(std::move(id));
    w->salts.push_back(std::move(salt));
  }
  return Queue(env, w);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor props[] = {
      {"isSupported", nullptr, IsSupported, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
      {"sign", nullptr, Sign, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
      {"remove", nullptr, Remove, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
      {"passkeyInfo", nullptr, PasskeyInfo, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
      {"passkeyCreate", nullptr, PasskeyCreate, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
      {"passkeyGet", nullptr, PasskeyGet, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
  };
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
