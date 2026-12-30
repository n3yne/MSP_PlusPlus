# Your MSP++ plugin repository

Copy this folder into a new GitHub repository to publish your own MSP++ plugins.

Adding a repository inside MSP++ comes in a later version of the app. Until then you can build and publish, but nobody can add it yet. A plugin can also be installed by hand: download its `.mspplugin` file and use **Settings → Plugins → Installed → Import Plugin File**.

## Set up

1. Get MSP++'s scripts: `git clone https://github.com/n3yne/MSP_PlusPlus`
2. Make your signing key: `node MSP_PlusPlus/scripts/build-plugin-repository.js --new-key`. It writes `repository-key.txt` and prints the key's fingerprint.
3. In your repository on GitHub, add an Actions secret called `MSPP_REPOSITORY_KEY` with the contents of that file. Keep a copy somewhere safe, and never commit it.
4. Set your repository's name and homepage in `repository-info.json`.
5. In `.github/workflows/publish.yml`, set both `ref:` lines to the newest MSP++ release that has `scripts/build-plugin-repository.js`. The scripts handle your key, so you can use that release's commit hash instead of its tag, which can never move.
6. Push to `main`. The workflow publishes `repository.json` and your packages to a release called `plugin-directory`. Your repository has to be public.

Publish the fingerprint where your users can see it, such as your README. MSP++ shows it when they add your repository.

If people add your repository by another address than the GitHub one, give them the address the file is really at, not a short link: package file names are looked up beside the address they add.

## Your plugins

Each plugin is a folder in `plugins/`, with a `manifest.json` as described in [MSP++'s plugin guide](https://github.com/n3yne/MSP_PlusPlus/blob/main/docs/plugins.md). Replace `x-example` with your own.

- Every id starts with `x-`, and the folder has the same name. That keeps your plugins from clashing with MSP++'s own.
- Each needs a `name`, `description`, `category` (or `site`) and a `version` like `1.0.0`.
- Every new version needs a new `changelog`: one to three plain sentences.
- `requires` and `minPluginVersions` can name your own plugins or MSP++'s, and nothing else.
- A published version can't change. Raise the version to publish a fix.

## Building on your computer

```sh
node path/to/MSP_PlusPlus/scripts/build-plugin-repository.js build . dist-repository
MSPP_REPOSITORY_KEY="$(cat repository-key.txt)" node path/to/MSP_PlusPlus/scripts/build-plugin-repository.js sign dist-repository
```

Building can run your plugins' code, so don't have the key in your environment while you do it.

## If you change or lose your key

MSP++ stops offering anything from your repository to people who already added it until they accept the new key. Tell them why, and publish the new fingerprint.
