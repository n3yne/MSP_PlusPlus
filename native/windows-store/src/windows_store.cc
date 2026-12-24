// MSP++ Store updates: a small Node-API addon over Windows' StoreContext.
//
//   hasUpdate(hwnd?: Buffer) -> Promise<boolean>
//
// Asks the Microsoft Store whether it has a newer package than the installed
// one (GetAppAndOptionalStorePackageUpdatesAsync). It only answers yes or no:
// the Package in each result is the installed one, so there is no new version
// number to read. It only works inside the Store package. Windows limits real
// checks to one per 30 minutes and ten per day; extra calls get the last answer.
//
// The Store requires the call to be made on the UI thread and, for a desktop
// app, with an owner window (else error 0x80070578). So unlike the other MSP++
// addons this starts the call on the JS thread (Electron's UI thread). Starting
// it is a short synchronous step there; the wait for the answer isn't, and the
// answer comes back through a threadsafe function.
//
// Uses only the Node-API C interface, so one build works with every Electron
// that has the same Node-API version.

#define NAPI_VERSION 8
#include <node_api.h>

#include <windows.h>
// Both must come before the winrt headers for IInitializeWithWindow to work.
#include <unknwn.h>
#include <shobjidl_core.h>

#include <cstdint>
#include <cstring>
#include <string>

#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Services.Store.h>

using winrt::Windows::Foundation::AsyncStatus;
using winrt::Windows::Services::Store::StoreContext;

namespace {

struct Work {
  napi_deferred deferred = nullptr;
  napi_threadsafe_function tsfn = nullptr;
  // Kept until the promise settles, and released on the JS thread.
  StoreContext context{nullptr};
  bool hasUpdate = false;
  std::string error;
};

std::string HresultMessage(const char* what, HRESULT hr) {
  char buf[96];
  wsprintfA(buf, "%s failed (0x%08lX)", what, static_cast<unsigned long>(hr));
  return buf;
}

const char* const kCall = "GetAppAndOptionalStorePackageUpdatesAsync";

void Reject(napi_env env, napi_deferred deferred, const std::string& message) {
  napi_value text, error;
  napi_create_string_utf8(env, message.c_str(), NAPI_AUTO_LENGTH, &text);
  napi_create_error(env, nullptr, text, &error);
  napi_reject_deferred(env, deferred, error);
}

// Runs on the JS thread. env is null when Node is shutting down.
void Settle(napi_env env, napi_value /*callback*/, void* /*context*/, void* data) {
  Work* w = static_cast<Work*>(data);
  if (env) {
    if (w->error.empty()) {
      napi_value result;
      napi_get_boolean(env, w->hasUpdate, &result);
      napi_resolve_deferred(env, w->deferred, result);
    } else {
      Reject(env, w->deferred, w->error);
    }
  }
  delete w;
}

// Starts the check. Throws winrt::hresult_error if it can't be started.
void Start(Work* w, HWND hwnd) {
  w->context = StoreContext::GetDefault();
  if (hwnd) winrt::check_hresult(w->context.as<::IInitializeWithWindow>()->Initialize(hwnd));
  auto operation = w->context.GetAppAndOptionalStorePackageUpdatesAsync();
  // Runs on another thread, so it only reads the answer and hands it over.
  operation.Completed([w](auto const& op, AsyncStatus /*status*/) {
    try {
      auto updates = op.GetResults();
      if (updates) {
        w->hasUpdate = updates.Size() > 0;
      } else {
        w->error = std::string(kCall) + " returned nothing";
      }
    } catch (winrt::hresult_error const& e) {
      w->error = HresultMessage(kCall, e.code());
    } catch (...) {
      w->error = std::string(kCall) + " failed";
    }
    // Once queued, w belongs to Settle and may already be gone.
    napi_threadsafe_function tsfn = w->tsfn;
    if (napi_call_threadsafe_function(tsfn, w, napi_tsfn_blocking) == napi_ok) {
      napi_release_threadsafe_function(tsfn, napi_tsfn_release);
    }
  });
}

napi_value HasUpdate(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  HWND hwnd = nullptr;
  napi_valuetype type = napi_undefined;
  if (argc > 0) napi_typeof(env, argv[0], &type);
  if (type != napi_undefined && type != napi_null) {
    bool isBuffer = false;
    void* bytes = nullptr;
    size_t length = 0;
    napi_is_buffer(env, argv[0], &isBuffer);
    if (isBuffer) napi_get_buffer_info(env, argv[0], &bytes, &length);
    if (!isBuffer || length < 4 || length > 8) {
      napi_throw_type_error(env, nullptr, "hwnd must be a window handle Buffer");
      return nullptr;
    }
    uintptr_t handle = 0;
    std::memcpy(&handle, bytes, length < sizeof(handle) ? length : sizeof(handle));
    hwnd = reinterpret_cast<HWND>(handle);
  }

  Work* w = new Work();
  napi_value promise, name;
  if (napi_create_promise(env, &w->deferred, &promise) != napi_ok) {
    delete w;
    return nullptr;
  }
  napi_create_string_utf8(env, "msp-store-updates", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, nullptr, nullptr, name, 0, 1, nullptr, nullptr, nullptr,
                                      Settle, &w->tsfn) != napi_ok) {
    Reject(env, w->deferred, "Couldn't start the Store update check");
    delete w;
    return promise;
  }
  // A check that never answers mustn't keep the app open.
  napi_unref_threadsafe_function(env, w->tsfn);

  std::string error;
  try {
    Start(w, hwnd);
  } catch (winrt::hresult_error const& e) {
    error = HresultMessage(kCall, e.code());
  } catch (...) {
    error = std::string(kCall) + " failed";
  }
  if (!error.empty()) {
    // The completion handler was never set, so w is still ours.
    napi_release_threadsafe_function(w->tsfn, napi_tsfn_release);
    Reject(env, w->deferred, error);
    delete w;
  }
  return promise;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor props[] = {
      {"hasUpdate", nullptr, HasUpdate, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
  };
  napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
