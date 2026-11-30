<p align="center">
	<img src="static/icons/icon-128.png" alt="Seagull Translator logo" width="96" height="96">
</p>

<h1 align="center">Seagull Translator (갈매기)</h1>

<p align="center">A Chrome extension that translates web pages in place with the local Claude Code CLI</p>

## Overview

<p align="center">
	<img src="./screenshot.png" alt="Screenshot of the extension" width="300">
</p>

Seagull Translator is a Chrome extension for people who read English documentation and want to study English at the same time. Pages stay in their original language until you ask for a translation. When you click the toolbar icon, a popup opens and the current tab is translated into Korean.

- Paragraphs on screen are translated first, then the rest of the page.
- Hover over a translated sentence to see the original text.
- Terms worth learning get a dotted underline. Hover over the underline to see the original term, its translation, and its meaning.
- The popup lists the terms on the current page. Click a term to scroll to the paragraph where it first appears.
- A sentence is sent to Claude only once per page. Reloading the page clears the cache.
- You can change the target language and the source language in the settings. By default, the source language is detected automatically and the target language is Korean.

Translation runs through the Claude Code CLI (`claude -p`) that is logged in on your PC, with the `claude-sonnet-5-5` model, so no API key is needed. A browser extension cannot start processes, so the extension uses Chrome Native Messaging to launch a local Node host, and the host calls the CLI.

```
Extension (content script) → service worker → Native Messaging host (Node) → claude -p
```

## Requirements

- **Windows 10 or 11. The host install script supports only the Windows registry.**
  - Linux and MacOS are not supported. If code to run `claude -p` is implemented, it will be available.
- Chromium (Chrome, Edge, etc.)
- Node.js 24 or later
- pnpm 11
- Claude Code CLI. (you must be logged in.)

## Getting started

1. Install the dependencies.

	```
	pnpm install
	```

2. Build the extension and the host.

	```
	pnpm build
	```

	The build writes two folders:

	- `dist/extension`: the extension that you load in Chrome
	- `dist/host`: the Native Messaging host

3. Run the tests and the type check.

	```
	pnpm test
	pnpm typecheck
	```

After you change the source, run `pnpm build` again and click the reload button of the extension in `chrome://extensions`.

| Command | What it does |
| --- | --- |
| `pnpm build` | Builds `dist/extension` and `dist/host` |
| `pnpm test` | Runs the vitest unit tests |
| `pnpm typecheck` | Checks types with `tsc --noEmit` |
| `pnpm install-host` | Installs the host and registers it in the registry |
| `pnpm uninstall-host` | Removes the registry keys and the generated host files |

## Usage

### 1. Install the host

Run `pnpm build` first so that `dist/host` exists. Then install the host:

```
pnpm install-host
```

`install-host` does the following:

- Finds the real paths of `node` and `claude.exe` and writes them to `dist/host/host-config.json` and `dist/host/seagull-host.cmd`.
- Writes the host manifest, `dist/host/manifest.json`. The manifest accepts calls only from the extension ID `innfcfdhbkfddphkdigojgalmkpbnolc`.
- Registers keys for Chrome, Edge, and Chromium under `HKCU\Software\...\NativeMessagingHosts\me.daegyeo.seagull_translator`. Administrator rights are not needed.

Run `pnpm build` and `pnpm install-host` again in these cases:

- You changed your Node version. When a version manager such as fnm switches versions, the recorded `node` path stops working.
- You moved the project folder.
- The `claude` install location changed.

### 2. Add the extension

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select the `dist/extension` folder.
4. Check that the ID of Seagull Translator in the list is `innfcfdhbkfddphkdigojgalmkpbnolc`.

The `key` in `static/manifest.json` fixes the ID. If the ID is different, the host rejects the calls.

You can also use a prebuilt extension instead of `dist/extension`. Download `seagull-translator-v<version>.zip` from the [Releases page](https://github.com/SkyLightQP/seagull-translation/releases), unzip it, and select the unzipped folder in step 3. The prebuilt extension has the same ID. You still need the host from step 1.

### 3. Translate a page

1. Open the page that you want to translate.
2. Click the Seagull Translator icon in the toolbar. The popup opens and translation starts.
3. Check the progress and the term list in the popup.

The popup labels are in Korean. In the popup, you can do the following:

- Use the **원문 보기** (Show original) and **번역 보기** (Show translation) control at the top to switch the whole page between the original and the translation. The selected side is highlighted. Switching does not call Claude.
- Before translation starts, or on a tab that cannot be translated, both sides of the control are disabled.
- If some paragraphs failed to translate, click **재시도** (Retry) to send only those paragraphs again.
- Click the gear button to change the target language and the source language. When you change a setting, the tabs that are being translated start over.

The popup closes when you click the page or switch tabs, but translation continues. Open the popup again to see the progress of that tab. Reloading the page or navigating to another page turns translation off and clears the cache.

### Troubleshooting

| Popup message | Fix |
| --- | --- |
| The translation host is not installed | Run `pnpm build` and `pnpm install-host`, then click **재시도** (Retry) in the popup |
| The Claude Code CLI cannot be found | Install the Claude Code CLI, run `pnpm install-host` again, then click **재시도** (Retry) |
| Claude login is required | Run `claude` in a terminal and log in, then click **재시도** (Retry) |
| This page cannot be translated | The tab is a `chrome://` page, or it was opened before the extension was installed or reloaded. Reload the tab |

The host writes a log of its calls to `%LOCALAPPDATA%\seagull-translator\host.log`.

### Uninstall the host

```
pnpm uninstall-host
```

## License

[MIT](LICENSE)
