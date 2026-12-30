# MSP++ privacy policy

[Docs home](README.md) › Privacy policy

*Last updated: December 30, 2026. Applies to MSP++ 0.8.9 and later, including the Microsoft Store version.*

MSP++ is a free, open-source desktop app published by Esscey (GitHub: [n3yne](https://github.com/n3yne)). This page explains what information MSP++ handles and where it goes.

**The short version:** MSP++ has no servers of its own and no accounts. It doesn't collect analytics, telemetry, crash reports or advertising data, and the publisher never receives your information. Everything MSP++ stores stays on your PC. It only sends information to the websites and services that you choose to use in it.

## Information stored on your PC

MSP++ keeps its data in your user profile on your PC (see [Files and folders](data-files.md) for every file). This includes:

- **Your settings and plugin settings**, such as the sites you use, bookmarks, canned responses and tab colours.
- **Browsing data** for the sites you open in MSP++, such as cookies and sign-ins, the same as a web browser keeps.
- **Plugin data** that you create, such as note backups, time entries, reminders and recent tickets. These can contain ticket details from your ticketing system.
- **API keys and sign-ins** that you enter for Freshservice or AI services. These are encrypted with Windows' own protection (DPAPI) or the macOS keychain. The same applies to keys and OAuth client secrets for other web APIs you add to the Metrics Bar.
- **Sound files** you add for notifications, copied into the data folder.
- **Export files** you make with Export Settings. They hold your settings and whatever you tick, such as notes or chats that contain ticket details, and stay where you save them. API keys go in only if you encrypt the file with a password and tick them.
- **A log file** of warnings and errors from MSP++, its plugins and the sites you open (0.8.13 and later), kept to about 4 MB. API keys, passwords and tokens are removed before it's written. It never leaves your PC unless you copy it yourself with **Copy Diagnostics**, which only puts it on your clipboard.
- **Password Vault** entries, if you use that plugin. The vault is encrypted with your master password and, on Windows, can be unlocked with Windows Hello or a FIDO2 security key such as a YubiKey. Your Windows Hello biometrics and your security key's PIN never reach MSP++.

You can delete this data at any time by deleting the data folder or uninstalling MSP++. Uninstalling the Microsoft Store version also deletes the files it created.

## Information read from other apps on your PC

If you use **Import** in the [Bookmarks Bar](plugins/bookmarks-bar.md#import-from-chrome-or-edge) plugin, MSP++ reads the bookmarks list and profile names that Google Chrome and Microsoft Edge keep on your PC (their `Bookmarks` and `Local State` files), so it can list your profiles and copy the bookmarks you choose. It does this only when the Settings window opens and when you click **Import**. It never changes those files and never opens anything else in those folders, such as saved passwords, history or cookies. The bookmarks you import are stored in your MSP++ settings like any other bookmark and aren't sent anywhere. A bookmarks file you pick with **Import from a file…** is read once and not kept.

If you make MSP++ your default browser ([Links from Other Apps](settings.md#links-from-other-apps)), it receives every web link you open from other apps. It decides on your PC whether to open it or pass it to your other browser, and doesn't save the link. With **Follow Redirects to These Sites** on (the default is **Likely redirects**, app 0.9.4+), MSP++ asks the site in the link, and any it redirects to, where it leads: headers only, without cookies or sign-ins. Those sites see a request from your PC, as when opening the link, and may count an extra click. The log file notes only the first host name, the result and the number of redirects. To find your other browser it reads Windows' list of installed browsers and, from app 0.9.4, which one is the default (noted at each start in a file on your PC).

## Information sent to other services

MSP++ only connects to:

- **Websites you open** in its tabs, such as your Freshservice, ConnectWise Manage or ITFlow site. For ITFlow, Ticket Search and Quick Actions send their requests from your signed-in tab to your own ITFlow server, only when you use them. They receive what any browser would send them. Their own privacy policies apply. When [Note Backup](plugins/note-backup.md#formatting-and-pictures) copies a picture from a note into its backup, it asks for that picture from the same address the page shows it from, without your sign-in cookies when the page itself couldn't copy it.
- **Your ticketing system's API** (Freshservice, ConnectWise Manage), using the API key you provide, to show tickets and counts and to make changes you ask for, including replies and notes you choose to send to tickets (a reply is emailed by the ticketing system to the requester).
- **Web APIs you add** to the [Metrics Bar](plugins/metrics-bar-rest-api.md), with the key or client ID and secret you enter, to show numbers. Their own privacy policies apply.
- **AI services you set up**, if you use an AI plugin: Hatz AI, OpenAI, Anthropic, Azure OpenAI, Microsoft 365 Copilot or the Copilot website. When you ask for a summary, a suggested note or a chat answer, the text you send and the ticket details needed for it go to that service under your own account. In the AI Assistant that includes any files or pictures you attach to a question. **Sort with AI** in [Work Queue](plugins/work-queue.md) sends your open tickets' numbers, subjects, priority, urgency, status, dates and, unless you turn it off, the start of each description, only when you click it. With the AI Assistant's optional **web search** turned on (off by default), the AI may also send short search words to the web: with Azure OpenAI MSP++ sends only the words (cleaned of emails, IP addresses and long numbers) to Azure's web search, and with Microsoft 365 Copilot and the Copilot website Copilot sends its own search words to Bing, outside Microsoft 365's enterprise data protection terms. Nothing goes to an AI service until you set one up and use it. Their own privacy policies apply.
- **Microsoft sign-in pages**, on Windows with **Use Windows Device Sign-On** on. MSP++ asks Windows for a short-lived proof that the PC is registered with your organisation and sends it only to Microsoft's sign-in pages, the same way Microsoft Edge does. You can turn this off in Settings → Sign-In & Permissions.
- **GitHub**, to download plugins from the MSP++ plugin directory and, outside the Microsoft Store version, to check for app updates. GitHub sees a normal download request (such as your IP address). MSP++ sends no personal information with it.
- **Plugin repositories you add** (app 0.9.4+), from other developers. MSP++ asks each one's host for its list of plugins and downloads from it, so the host sees those requests (such as your IP address).
- **Microsoft Store** (Store version only). MSP++ asks Windows' Store service whether there is a newer version, at startup and every 6 hours. Windows handles the request with the Store account signed in on the PC; MSP++ sends no information of its own.

MSP++ doesn't sell, rent or share your information with anyone else, and doesn't use it for advertising.

## Plugins

Features in MSP++ come from plugins in the MSP++ plugin directory, published by the same developer and covered by this policy. If you install a plugin from somewhere else, including a plugin repository you add, that plugin's developer is responsible for what it does.

## Children

MSP++ is a work tool for IT staff and isn't directed at children.

## Your choices

- Don't set up AI services, or remove their keys, to keep ticket data from going to them.
- Remove a plugin and tick **Also delete its saved data** to delete its data, or delete the data folder to remove everything.
- Turn off Use Windows Device Sign-On in Settings → Sign-In & Permissions.

Because the publisher doesn't receive or hold your information, there is nothing held by the publisher to access, correct or delete. Your data is on your PC and under your control.

## Changes

If this policy changes, the new version will be posted on this page with a new date. The full history is in the repository.

## Contact

Questions about this policy: open an issue at <https://github.com/n3yne/MSP_PlusPlus/issues>.
