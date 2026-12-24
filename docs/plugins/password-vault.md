# Password Vault

[Docs home](../README.md) › [All plugins](README.md) › Password Vault

**Stage:** [Alpha](../plugin-release-stages.md) · **Category:** Security · **Side panel tab:** 🔑 Vault · **Needs:** nothing

Keep passwords in an encrypted vault on this PC, opened with a master password. You unlock it with the master password or, if you've registered one, a security key such as a YubiKey (with its PIN) every time MSP++ starts, and again after a time you choose. Windows Hello can answer those later prompts. It can also fill in sign-in pages for you when you ask.

## Using it

- **Set up** – Open the 🔑 Vault tab and choose a master password of at least 12 characters, typed twice. There is **no way to recover the vault** if you forget it, so pick something you'll remember (a few unrelated words work well).
- **Unlock** – Type the master password, or press **Use security key** if you've [registered one](#security-keys-yubikey). After 3 wrong master passwords in a row, each further try waits longer (2, 4, 8, 16, then 30 seconds).
- **Add an entry** – **+ New**: name, username, password, website, folder and notes. The website is what auto-fill matches (see below). **Generate** makes a password: 8 to 64 characters with the character types you pick, or a passphrase of 3 to 10 words.
- **Bring logins from another password manager** – See [Import from CSV](#import-from-csv).
- **Find one** – Type in the search box (searches name, username, website and folder), or pick a folder.
- **Use one** – On each row, 👤 copies the username, 🔑 copies the password, and ↗ opens the website in a new tab. A copied password is cleared from the clipboard after 30 seconds, unless you've copied something else since. On Windows with MSP++ 0.8.9 or later, copied usernames and passwords are also kept out of clipboard history (`Win+V`) and cloud clipboard sync; on older versions they show up there and stay after the clipboard is cleared. Click a row to edit or delete the entry.
- **Fill a sign-in page** – See [Auto-fill](#auto-fill).
- **Lock now** – The 🔒 button in the tab, or `Ctrl+Shift+L` from anywhere in MSP++. Locking also clears a copied password from the clipboard.

### Auto-fill

Auto-fill only happens when you ask for it, never just because a page loaded.

- **From the Vault tab** – With a sign-in page open in the current tab, the top of the Vault tab shows **This page** with the logins saved for that site. Press **Fill** next to one. If there's none, **+ Add** starts a new entry for the site.
- **From the keyboard** – `Ctrl+Shift+F` fills the current tab with the login for its site. If the site has more than one, it uses the one you filled last; press `Ctrl+Shift+F` again within 10 seconds for the next one. When it can't fill (the vault is locked, or there's no login for the site), a Windows notification says why.
- **Sign-in profiles** (0.8.12.2+, with MSP++ 0.8.13+) – An entry can be for one [sign-in profile](../browser.md#sign-in-profiles) (**Sign-in profile** in the entry, **Any profile** by default; a new entry made from a tab in a profile starts with that profile). In a tab, its profile's logins come first in **This page** and for `Ctrl+Shift+F`, then logins for any profile, then other profiles' logins. Handy for a customer's tenant admin login that should be offered only in that customer's profile tabs first. The Temporary profile can't be chosen, since nothing in it lasts.
- **Two-step sign-ins** – On pages that ask for your email first and the password on the next page (like Microsoft's), press **Fill** or `Ctrl+Shift+F` once on each page.
- **Sign-in boxes in a frame** – Some pages put the sign-in form in a frame, often an embedded sign-in box from another site. A login fills a frame when the **frame's own site** matches the entry's website, even if the page around it is a different site. The **This page** list shows those logins with *in a frame · site*. If both the page and a frame match, it fills whichever has the sign-in boxes.
- It fills the boxes but doesn't press **Sign in**; you do that (after a fill, `Enter` usually works).

**Which sites a login fills:**

| Entry's website | Fills on |
|---|---|
| `https://service.rakedigital.com` | `service.rakedigital.com` only (`www.` is ignored) |
| `https://rakedigital.com` with **Also auto-fill on its subdomains** ticked | `rakedigital.com` and any address ending in `.rakedigital.com` |

Tick **Also auto-fill on its subdomains** in the entry only when you trust every site under that name. It's ignored for names anyone can have a subdomain of, such as `co.uk`, `github.io`, `azurewebsites.net` or `freshservice.com`: those entries only fill their exact site. It's off by default, so a login for one client's `x.freshservice.com` is never offered on another client's tenant.

**Safety checks:** it only fills `https://` pages, only when the page in the tab right now, or a frame in it, matches the entry's website (it checks again at the moment it fills, in case the page changed). In a frame, the login only goes into that frame, never into the page around it or into other frames, and the frame must be `https://` too. When more than one place matches, it first asks each one which boxes it has, without sending the login, and fills only the best one. The password goes from the vault straight into the page and never passes through the side panel. Once filled, the page can read what's in the box, just as it can when you type it, so only fill sites you trust.

### Import from CSV

Brings your logins over from another password manager in one go, instead of typing them in one at a time.

1. Export your logins as a CSV file from the other password manager:
   - **Bitwarden** – *File › Export vault*, format **.csv**.
   - **KeePass 2** – *File › Export*, **KeePass CSV (1.x)**.
   - **KeePassXC** – *Database › Export › CSV File*.
   - **Chrome** – *Google Password Manager › Settings › Export passwords* (`chrome://password-manager/settings`).
   - **Edge** – *Settings › Passwords*, then *⋯ › Export passwords*.
   - **Firefox** – *Passwords › ⋯ › Export passwords*.
2. In the Vault tab, press **⚙**, then **Import from CSV…** (or, in an empty vault, the **import them from a CSV file** link), and choose the file.
3. It shows how many logins it found, which kind of export it is, and the first few names, before anything is added. Press **Import**, or **Cancel** to add nothing.
4. **Delete the CSV file** afterwards: it holds every password in plain text. Tick **Delete the CSV file after importing** to have Password Vault delete it for you (it's deleted, not moved to the Recycle Bin). Also empty the Recycle Bin if you deleted it by hand.

What comes across: name, username, password, website, notes and folder. Other CSV files work too when their first row names the columns in a usual way (*name* or *title*, *username*, *password*, *url* or *website*, *notes*, *folder* or *group*).

- A login with the **same website, username and password** as one already in the vault (or earlier in the file) is left out, so importing the same file twice adds nothing.
- Bitwarden's secure notes, cards and identities are skipped; so are rows with no username and no password.
- When a login has no name, its website (or username) is used.
- If a Bitwarden login has several websites, the first web address is kept; the others go nowhere, so check those entries.
- KeePass and KeePassXC groups become folders, without the top-level group (`Root/Customers` becomes `Customers`).
- Imported logins fill **this site only**; tick **Also auto-fill on its subdomains** in an entry afterwards where you want that.
- The vault holds up to 5,000 entries; logins past that are left out and the message says how many.

The file is read by MSP++'s main process. The side panel only sees the count and the first few names and usernames, never the passwords.

### When it asks for the password again

| What happens | Result |
|---|---|
| MSP++ starts | Locked: only the master password or a registered security key opens it |
| The re-prompt time passes (counted from when you last unlocked) | Asks again: Windows Hello, a security key or the master password, whichever are set up |
| Windows locks or the PC sleeps (if that setting is on) | Asks again, as above |
| **Lock now** or `Ctrl+Shift+L` | Locked: only the master password or a registered security key opens it |
| 5 wrong master passwords when it asks again | Locked: only the master password or a registered security key opens it |
| MSP++ closes | Locked, and the key is wiped from memory |

While it's asking again, the vault's key and entries are wiped from memory, not just hidden.

With **Ask for the password again** set to **Immediately**, leaving the Vault tab asks again, so use **Fill** in the tab rather than `Ctrl+Shift+F`.

## Settings

In the Vault tab, behind the **⚙** button (the vault must be unlocked). They're stored inside the encrypted vault, so they can't be changed while it's locked. Making the vault **less strict** (a longer re-prompt time, turning off locking on sleep, leaving passwords on the clipboard longer) needs the master password.

| Setting | What it does | Default |
|---|---|---|
| Ask for the password again | **Immediately** (whenever you leave the Vault tab, hide the side panel or minimise MSP++), after **15 minutes**, **1 hour**, **4 hours** or **8 hours**, or **Never, until MSP++ closes**. | After 4 hours |
| Ask again when Windows locks or the PC sleeps | Asks again on Windows lock (`Win+L`) and sleep. | On |
| Clear a copied password from the clipboard after | 10 seconds, 30 seconds, 1 minute, 2 minutes or never. | 30 seconds |
| Windows Hello | Lets your face, fingerprint or PIN answer when the vault asks again. Turning it on needs the master password. Only shown on Windows PCs with Windows Hello set up. | Off |
| Security keys | Register FIDO2 security keys (such as a YubiKey) that can open the vault instead of the master password, at start and on every re-prompt. Adding or removing one needs the master password (removing one also changes the vault key: see below). Up to 8. Only shown on Windows 11 22H2 or later with a newer MSP++ (see below). See [Security keys](#security-keys-yubikey). | None |
| Change master password | Needs the current one. Entries stay, but the vault is encrypted again with a new key and its `.bak` copy is replaced, so the old password no longer opens it (or any later save). Windows Hello and the security keys are turned off, because they held the old key: turn them on again afterwards (each key needs adding again). Encrypted copies saved earlier still open with the old password. | – |
| Import from CSV… | Adds logins from another password manager's CSV export. See [Import from CSV](#import-from-csv). | – |
| Save an encrypted copy… | Saves the vault file, still encrypted, wherever you choose. It opens with the master password you had when you saved it. | – |
| Delete the vault | Needs the master password. Removes the vault and its `.bak` copy from this PC. | – |

**Settings → Plugins → Password Vault** only explains where these are.

### How Windows Hello works here

Windows Hello needs MSP++ 0.8.5 or later. When you turn it on, Windows Hello makes a key for the vault ("MSP++ password-vault") that never leaves Windows and only works after your face, fingerprint or PIN. The vault's key is then encrypted with a key that can only be rebuilt from that Windows Hello key, so **only Windows Hello can open that copy**. Bitwarden's desktop app works the same way.

MSP++ talks to Windows Hello through a small built-in Windows module (Windows' own KeyCredentialManager), not through scripts.

That copy is kept inside the encrypted vault, so it can only be read after the master password has opened the vault once. That's why Windows Hello can never open the vault when MSP++ starts.

### Security keys (YubiKey)

Needs a MSP++ release newer than 0.8.13 beta 1 (the one that adds `api.windowsPasskey`) and Windows 11 22H2 or later. In **⚙ → Security keys**, enter the master password, give the key a name and press **Add a security key**. Windows asks twice: touch the key and enter its PIN to register it, then once more to set it up. After that, **Use security key** on the unlock screen opens the vault with just the key and its PIN. This works when MSP++ starts and on every re-prompt, so with a key registered, the rule is: **the master password OR a registered security key opens the vault**.

- **The key's PIN is always required**, as well as touching the key. A lost key without its PIN opens nothing, and the key locks itself after 8 wrong PINs. Set a PIN on the key first if it has none (Windows offers to).
- **Register two keys** (a daily one and a spare). The master password always still works, so losing a key never locks you out; remove the lost one in settings. **Removing a key (0.8.14.1) needs the master password and encrypts the vault again with a new key**, as changing the master password does, so the removed key can't open the vault file or its `.bak` (which is replaced). Encrypted copies you saved earlier (**Save an encrypted copy**) or any older copy of the file still open with that key and its PIN. That also turns off Windows Hello and removes your other keys, because they held the old vault key: add them again afterwards.
- **It takes a key that supports `hmac-secret`.** YubiKey 5 series and other recent FIDO2 keys do. Windows Hello's own passkeys and phone passkeys are not used, because they don't give the app a secret.
- **How it works:** the key makes a credential just for the vault (stored on the key, not as a sign-in account, so it doesn't use one of the key's limited passkey slots). To unlock, Windows asks the key for a 32-byte secret that only that key can produce for a salt stored with it. The vault's key is encrypted by a key made from that secret, kept in the vault file next to the master password's copy. Either copy opens the same vault, so nothing is encrypted again.
- **Because of that, a registered key lets someone who has your PC, the key and its PIN open the vault without the master password.** That's the trade for convenience (the same as unlocking Bitwarden with a security key). Don't register a key you keep with the PC, or use a short PIN.
- Windows brings its security key prompt in front of MSP++; if you don't see it, check behind the MSP++ window.

## Data

`plugins\password-vault\vault.json` in the [data folder](../data-files.md#plugin-data-datapluginsplugin-id), and `vault.json.bak`, the version before the last save. Both are fully encrypted: entry names, usernames, websites, notes, folders and the vault's settings included. Only the format version, the Argon2 settings and, if you've registered security keys, each key's name, date and credential id (not secrets) are readable.

See [Moving the vault to another PC](#moving-the-vault-to-another-pc) for backups. Removing the plugin keeps the file unless you tick **Also delete its saved data**.

### Moving the vault to another PC

Tick **Password vault** in **Settings → Backup & Help → Move Settings to Another PC** before **Export Settings…**. It's off by default. Needs Password Vault 0.9.1.0 and MSP++ 0.8.13 or later.

- **Unlock the vault first.** If it's locked, the rest is still exported, and a notification says why the vault was left out (from MSP++ 0.9.3 the line under the Export button says why too). The vault locks again after the time you chose, so unlock it just before you export.
- The vault goes in **still encrypted**, exactly as it is on disk. It opens with the master password it had when exported, or with a registered security key. Anyone who gets the export file can try to guess that password, so keep the file somewhere safe.
- On a new PC (MSP++ 0.9.2 or later), pick **[Import settings from backup…](../getting-started.md#first-start-choose-your-plugins)** on the first-start screen: it installs Password Vault and adds the vault. Otherwise, install Password Vault first, restart MSP++, then **Import Settings…** and leave the import box ticked.
- **A vault already on that PC is never replaced or merged.** To use the one in the file, delete that PC's vault (⚙ in the Vault tab), then import again. It also isn't restored while only that PC's `vault.json.bak` is left; move that file away first.
- Windows Hello doesn't move to another PC. Unlock with the master password, then turn Windows Hello off and on again in the vault's settings.

You can also copy `vault.json` (or an **encrypted copy**) to the same place on the other PC.

### Encryption

| Part | How |
|---|---|
| Master password | Never stored. Turned into a key with Argon2id: 64 MiB of memory, 3 passes, 4 lanes, a random 16-byte salt (Bitwarden's defaults). |
| Vault key | 32 random bytes, stored only encrypted by the master password's key. Changing the master password re-encrypts just this. |
| Vault data | The whole vault as one block, AES-256-GCM with the vault key and a fresh random nonce on every save. Any change to the file, including its header, stops it opening. |
| Windows Hello | The key is derived (HKDF-SHA-256) from Windows Hello's signature over a random challenge. |
| Security key | The key is derived (HKDF-SHA-256) from the 32-byte hmac-secret a FIDO2 key returns for a random 32-byte salt, with the key's PIN required. Each registered key has its own slot, a copy of the vault key encrypted with that key, in the vault file's header. A file with slots is format version 2 (older plugin versions refuse it rather than lose the slots on a save). |
| Memory | The keys are held only in MSP++'s main process, never in web pages or the side panel, and are zeroed when the vault locks. |

Argon2id comes from [hash-wasm](https://github.com/Daninet/hash-wasm) (MIT, included in the plugin). AES-GCM, HKDF and random numbers come from Electron's built-in crypto.

## Limits and known issues

- **Not tested on a Windows PC yet.** It has been tested on Linux, with automated tests, and by building and loading the Windows Hello module on a Windows build server (which has no Windows Hello), and nobody has reviewed it for security professionally.
- **Windows Hello** needs MSP++ 0.8.5 or later; on older versions the option doesn't show and the master password works as usual. MSP++ brings the Windows Hello prompt to the front, but if you don't see it, check behind the MSP++ window.
- **Security keys** need a MSP++ release newer than 0.8.13 beta 1 and Windows 11 22H2 or later; on older versions the option doesn't show and the master password works as usual. They have **not been tested on a real YubiKey yet**. If a key was reset (which erases its credentials), it can't open the vault any more: use the master password, remove it in settings and add it again.
- If Windows Hello's key for MSP++ is removed or reset (for example after a Windows Hello PIN reset), Windows Hello can't open the vault any more. Use the master password, then turn Windows Hello off and on again.
- **Malware on the PC** can read the vault while it's unlocked. No password manager can stop that; short re-prompt times and locking on sleep keep the window small.
- **Other plugins** run with full access inside MSP++, so a harmful plugin could reach the vault. Only install plugins from the MSP++ plugin directory.
- Decrypted text can stay in memory for a while after locking, until it's overwritten. JavaScript can't wipe it on demand.
- Some unusual sign-in pages may not be recognised. Copy the username and password with 👤 and 🔑 instead.
- Auto-fill needs Password Vault 0.8.8.1 or later, which needs MSP++ 0.8.7 or later. Filling inside frames needs Password Vault 0.8.12.0 or later.
- A sign-in frame that loads well after the page may take a moment to appear in **This page**; `Ctrl+Shift+F` always looks at the frames there are when you press it.
- On a page that embeds another site's sign-in frame, the page can't read the frame's boxes, but it can cover or disguise the frame. Only fill when you can see what you're signing in to.
- **Import** reads CSV exports only (not Bitwarden's .json, KeePass's .kdbx or 1Password's .1pux), in UTF-8, up to 10 MB or 20,000 rows. One-time codes (TOTP), custom fields and passkeys are not imported. Import needs Password Vault 0.8.12.1 or later.
- There's no plain-text export.

## See also

- [Keyboard shortcuts](../keyboard-shortcuts.md)
- [Files and folders](../data-files.md)
- [Side panel](../side-panel.md)
