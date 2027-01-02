<div align="center">

<img src="docs/logo.png" alt="SD100 Studio" width="112" />

# SD100 Studio

**One animation. Screen and keys. One timeline.**<br />
An offline Windows tool that turns any GIF or WebM into a synchronized animated background<br />
for the CORSAIR GALLEON 100 SD and hands it to Stream Deck.

[![Version](https://img.shields.io/badge/version-1.2.0-7c62f5)](CHANGELOG.md)
[![Windows](https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-0078d4)](#get-started)
[![Stream Deck](https://img.shields.io/badge/Stream%20Deck-7.1%2B-5b45d6)](#install-on-the-galleon)
[![Electron](https://img.shields.io/badge/Electron-44-47848f)](https://www.electronjs.org/)
[![License](https://img.shields.io/badge/license-MIT-3fb950)](LICENSE)

[Get started](#get-started) · [Features](#features) · [Shortcuts](#keyboard-shortcuts) · [Changelog](CHANGELOG.md) · [Report an issue](https://github.com/maddoxhuang/galleon-100-sd-studio/issues)

</div>

---

![SD100 Studio with the bundled sample open](docs/screenshot.png)

## Features

- **Any GIF or WebM**: any size and any length, with no file size limit. WebM (VP8 or VP9) is converted to GIF at 10, 15, 20, 25 or 30 fps.
- **Install to keyboard**: one button checks the player plugin, updates it if needed and hands the finished profile to Stream Deck.
- **With or without the plugin**: the player plugin keeps the screen and keys exactly in step. If you would rather not install it, Stream Deck can play the animation by itself, with [some limits](#play-without-the-plugin).
- **Live 720×1280 preview** of the whole device face, with drag, scroll-to-zoom and keyboard framing. Choose *Fill & crop* or *Black bars*, and optionally black out everything the hardware does not show.
- **Projects and undo**: save your work as a project, continue later, and step back and forth through your changes.
- **Made for the keyboard**: the screen and all 12 keys play on one shared timeline with the player plugin, with native dial navigation and a second page that keeps every key free.
- **Works with your own profile**: add the animation to a copy of a GALLEON profile you already use. Your pages, actions and icons are kept. Without the plugin, keys with your own actions can be [part of the animation](#your-own-keys-on-the-animation).
- **Plain GIFs too**: `screen.gif` (720×384) and `keys.gif` (the full 720×1280 canvas).
- **Player plugin and sample animation included**, so nothing has to be downloaded separately.
- **Fully offline**: everything is processed on your computer, and the app makes no network requests.
- **English and Simplified Chinese** interface.

## Why a plugin?

> [!NOTE]
> The Stream Deck app currently has a bug with the GALLEON 100 SD: when an animated GIF is used as a background, the keys do not animate. They stay on a still image.

To work around this, SD100 Studio comes with a small player plugin, listed in Stream Deck as **GALLEON Screen Player**. The generated profile embeds the whole animation, and the plugin plays it: it decodes each frame and sends the screen and key images straight to the device, so the screen and all 12 keys move together on one timeline. This is why the plugin is installed once in addition to the profile.

The plain `screen.gif` and `keys.gif` files can be exported as well, but because of this bug they cannot give you animated keys when you set them directly as backgrounds in the Stream Deck app.

### Play without the plugin

Choose **No plugin** under **Keyboard profile → Playback** to do without it. SD100 Studio then cuts the animation into 13 animated WebP pictures, one for the screen and one for each key, and Stream Deck plays them by itself. Installing works with the same button, and there is nothing to install besides the profile.

Stream Deck runs each picture on its own clock, so this has limits that SD100 Studio cannot remove:

| | In sync (player plugin) | No plugin |
|---|---|---|
| Screen and keys | Always show the same frame | Keys start later than the screen (0.1 to 1.5 seconds in our tests, more in long animations) and can drift further apart while playing |
| Frame rate | That of the source | Up to 16 frames per second |
| Keys on the animation page | Used by the plugin | Free for [your own actions](#your-own-keys-on-the-animation) |

Turning to another page and back starts the animation again. You can switch between both kinds of playback at any time and install the profile again.

## Get started

1. Download `galleon-100-sd-studio-<version>-windows-x64.exe` from [Releases](https://github.com/maddoxhuang/galleon-100-sd-studio/releases/latest). It is a portable single file; there is nothing to install.
2. Run it. The EXE is not code-signed, so Windows SmartScreen may warn you the first time; choose **More info → Run anyway**.
3. Open a GIF or WebM and adjust the framing.
4. Click **Install to keyboard** and [confirm in Stream Deck](#install-on-the-galleon).

Requirements: Windows 10 or 11 (x64) and the Stream Deck app 7.1 or later. The interface starts in English; switch to Simplified Chinese under **File → Settings…**. The choice is remembered.

### Workflow

1. **Open a source**: click **Open…**, press Ctrl+O or drop a GIF, a WebM or a project anywhere in the window. **Try the sample** opens the bundled 720×1280 sample.
2. **Frame it**: the canvas plays a live 720×1280 preview.
   - Drag to move the picture and scroll to zoom, or use the sliders under **Framing**.
   - Choose **Fill & crop** or **Black bars**. A right-click on the canvas offers the same commands.
   - **View → Show screen and keys only** blacks out everything outside the screen and keys. The mask only affects the preview, never the export.
   - Every change can be undone with Ctrl+Z.
3. **WebM only: choose a frame rate**. Set **Frame rate** to 10, 15, 20, 25 or 30 fps (default 20). The whole video is converted, without audio.
4. **Keyboard profile** (optional): **Profile name** sets the name shown in Stream Deck, **Playback** chooses between the player plugin and [no plugin](#play-without-the-plugin), and **Based on** adds the animation to a copy of one of your profiles; see [Use an existing profile](#use-an-existing-profile).
5. **Install to keyboard**, or press Ctrl+E to **export** files to a folder. There is no separate conversion step: the animation is converted when it is needed, with the progress in the window and on the taskbar, and an unchanged animation is not converted twice. You can cancel at any time.

### Projects

**File → Save** writes a `.sd100` project with your framing, profile options and copies of the source and of the profile you chose, so it still opens when the originals have moved. Recent files are listed on the start page and in the File menu. The app asks before it closes unsaved changes or opens a project over them. Windows does not know the file type, because the app is portable: open projects from the app or drop them on its window.

Opening another GIF or WebM only replaces the animation, without a question: the profile options stay, the framing starts again, and Ctrl+Z brings the previous animation back. A project file is not touched by this; saving asks for a new name.

### Use an existing profile

1. In the Stream Deck app, export your GALLEON profile to a `.streamDeckProfile` file.
2. In SD100 Studio, click **Choose…** under **Based on** and pick that file (up to 512 MB). The panel shows what will happen:
   - A profile without an SD100 Studio animation keeps all its pages and gets an animation page at the end. If no page leads there yet, page navigation is added to the empty left dial of the page next to it.
   - A profile that already has an SD100 Studio animation gets the new one in its place, with or without the plugin.
   - With **No plugin**, you can choose the pages yourself; see [below](#your-own-keys-on-the-animation).
3. Install or export as usual. The result is a new profile: your original file and the profile in Stream Deck are not changed.

#### Your own keys on the animation

With **No plugin**, the animated keys can do something:

1. In the Stream Deck app, set up the keys on one or more pages of your GALLEON profile and export the profile. Any action works, also those of other plugins.
2. In SD100 Studio, choose the profile under **Based on**, set **Playback** to **No plugin** and tick the pages under **Animation pages**. They all get the same animation. Without a tick, a new page is added for the animation and yours are left alone.
3. Install or export.

The keys keep their actions, settings and titles, and the pages keep their names and dials. The animation replaces the screen background and the icons of all keys on the ticked pages, also icons that change with the state of an action; use titles to tell the keys apart. Keys without an action are filled with the animation. An animation page made by SD100 Studio works the same way: put your actions on it in Stream Deck, export it and choose it under **Based on**.

Pages that already have an animation are ticked when you choose the profile. Untick one to keep what it shows. Every page holds its own copy of the pictures, so the profile grows with each page.

If you change such a profile back to **In sync**, your keys keep their actions but show their standard icon, and the top-left key has to be free for the plugin. The plugin plays on one page only, so a profile with the animation on several pages cannot be changed back.

#### Limits

A layout that cannot be reused safely, for example one with two animations of the plugin or with the left dial needed for navigation already in use, is rejected with an explanation.

> [!WARNING]
> The copy contains all actions of the original profile, including their settings, and so does a project that is based on it. Do not share them publicly.

## Keyboard shortcuts

| Shortcut | Action |
|----------|--------|
| Ctrl+O | Open a GIF, a WebM or a project |
| Ctrl+N | New |
| Ctrl+S / Ctrl+Shift+S | Save the project / save it under another name |
| Ctrl+I | Install to keyboard |
| Ctrl+E | Export |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Ctrl+1 / Ctrl+2 | Fill & crop / black bars |
| Ctrl+0 | Reset the framing |
| Ctrl+, | Settings |
| F1 | User guide |
| Alt or F10 | Move to the menu bar |

With the canvas focused:

| Key | Action |
|-----|--------|
| Arrow keys | Move the picture by 8 px (40 px with Shift) |
| `+` / `-` | Zoom in or out |
| `0` | Reset the zoom to 100% |

## Install on the GALLEON

1. Click **Install to keyboard**. If the player plugin is missing or older than the one in the app, Stream Deck asks whether to install it: click **Install** there. SD100 Studio notices when the plugin is ready and continues by itself. This step is left out with **No plugin**.
2. Stream Deck then opens the finished profile. Choose the GALLEON 100 SD and confirm the import. If the animation does not appear, switch to the new profile.
3. The animation is embedded in the profile, so SD100 Studio can be closed during playback. The Stream Deck app must keep running.

Stream Deck never replaces a profile. When you install one again, it adds a copy, with "copy" after the name; delete the old one in Stream Deck if you no longer need it.

To install on another computer, export **Stream Deck profile** and **Player plugin**; a profile made with **No plugin** needs only itself. There, double-click `GALLEON_Screen_Player_<version>.streamDeckPlugin` first and then the profile. Profiles from this version need plugin 2.2.0 or later; profiles exported with SD100 Studio 1.0.0 and 1.1.0 keep working.

## Outputs

Every frame is composited first, then scaled onto the **720×1280** master canvas with the same crop settings. GIFs keep their original frame delays. WebM is sampled at the chosen frame rate, and the total duration is kept to within the 10 ms resolution of GIF timing. The pictures for playback without the plugin are timed to the 64 Hz clock that Stream Deck draws on, which keeps the original speed.

| File | Contents |
|------|----------|
| `GALLEON 100 SD Background.streamDeckProfile`, or your own profile name | Recommended. Screen and 12 keys animated in sync, native dial page navigation and a Functions page |
| `screen.gif` | The 720×384 screen, from (0, 0) on the master canvas |
| `keys.gif` | The full 720×1280 master canvas: the screen, the 48 px hidden band below it and all key gaps. It is not a compact 480×640 grid |
| `GALLEON_Screen_Player_<version>.streamDeckPlugin` | The player plugin, for a computer without SD100 Studio |

Existing files are never replaced: a second `screen.gif` becomes `screen (1).gif`. The export folder is remembered.

Key positions on the master canvas, numbered left to right, top to bottom:

| Keys | X | Y | Size |
|------|---|---|------|
| 1–3 | 56, 280, 504 | 448 | 160×160 |
| 4–6 | 56, 280, 504 | 672 | 160×160 |
| 7–9 | 56, 280, 504 | 896 | 160×160 |
| 10–12 | 56, 280, 504 | 1120 | 160×160 |

The drawable hardware sizes (720×384 for the screen, 160×160 per key) follow the [galdeck HID implementation](https://docs.rs/galdeck/latest/galdeck/). The master canvas and the positions above are this tool's own export layout.

## Profile and player plugin

A new profile has two pages:

- **Animation page**: all 12 keys use the plugin's **GALLEON Synchronized Background** action. Pressing them does nothing. With **No plugin** they use Stream Deck's own **Go to Page** action, which leads to the page that is already open, with an animated icon, until you give them [your own actions](#your-own-keys-on-the-animation).
- **Functions page**: all 12 keys are free for your own actions.

Unless you enter a profile name, names follow the interface language. In English, the profile and its animation page are both named `GALLEON 100 SD Background` and the second page `Functions`; with the Chinese interface they get Simplified Chinese names.

On both pages the left dial uses the native Stream Deck **Action Trigger**: turn counterclockwise for the previous page or clockwise for the next page, and press it to return to the animation page (`PageIndex: 0`). No key is used for navigation. When you add pages, copy the left-dial action to them. This Action Trigger setup (Previous Page, Go to Page and Next Page, in that order) is copied from the GALLEON default profile that ships with Stream Deck 7.4; see Elgato's [Action Trigger guide](https://help.elgato.com/hc/en-us/articles/29655069662609-Elgato-Stream-Deck-Action-Trigger).

How playback works with the plugin:

- The top-left main key embeds the animation, so playback does not depend on the original file. For a GIF source this is the original picture data together with your framing, which the plugin applies during playback. The profile file is therefore about as large as the GIF. Comments and other metadata in the GIF are left out.
- WebM sources and GIFs that are too demanding to scale during playback (more than 1.8 million pixels per frame or 8 million pixels per second) are embedded as a finished 720×1280 GIF, which can be much larger than the source.
- The page backgrounds in the profile are still images of the first frame. They are only visible while the plugin is not playing.
- One decoder and one clock render the 720×384 screen JPEG and twelve 160×160 key JPEGs from the same frame and send them over the GALLEON display HID interface. The whole 720×384 screen is drawn as one image.
- Images go over USB one after another, so a frame can take a moment to update everywhere, but the screen and keys never drift onto separate looping timelines.
- When a frame cannot be sent in time, it is skipped on the original timeline, so delays do not build up. Frames that were already shown are kept in memory (up to 32 MB) and reused.
- Only one program may write to the display at a time, or it can stop responding and restart. During playback the plugin keeps checking that Stream Deck answers, and pauses as soon as it does not, for example while it changes pages.
- After the GALLEON has been disconnected, playback starts again by itself about a second after it returns.
- Leaving the animation page stops writing and releases the device; returning starts playback again. To restart the animation from the first frame, select any of the 12 animated keys in the Stream Deck app and click **Restart synced playback** in its settings; the screen and all keys restart together. The same settings show the frame rate, dropped frames, USB write time and frames sent.
- The key previews in the Stream Deck window are only refreshed about once a second, to leave time for the keyboard.
- Stream Deck's MCP server can read the playback data with the read-only method `get_playback_diagnostics` of the synchronized key action.
- The plugin settings follow the Stream Deck app's language: Simplified Chinese for Chinese (Simplified or Traditional), English otherwise. Action names in the Stream Deck action list are localized only for Simplified Chinese; every other language, including Traditional Chinese, shows them in English.

Notes:

- On the animation page, keep the top-left main key (it stores the animation) and the left-dial navigation, and leave the rest of the screen empty. Full-screen rendering covers the dial's static icon, but the dial still works.
- If you replace one of the animated keys with another action, that key shows the new action and no longer plays the synchronized animation.
- The profile's device model is `GRETSCH`, verified against `Galleon100SD_winDefault.streamDeckProfile` from Stream Deck 7.4. Export only includes your own pages and actions when you choose a profile under **Based on**.
- Profiles made with pre-release builds (plain GIF backgrounds, or four screen regions with plugin 1.x) keep playing the old way after you install this plugin; install the animation again to get synchronized playback.
- Actual alignment and USB display latency have to be checked on a real device.

The plugin source is in `streamdeck-plugin/`. Stream Deck provides the Node.js 24 runtime, and the Windows x64 native dependencies (`node-hid`, `sharp`) are bundled in the `.streamDeckPlugin` package.

- The plugin only talks to Stream Deck over its local WebSocket, and only uses the display interface of a single connected GALLEON (VID 1B1C, PID 2B18, interface 0). Other models are rejected.
- It only writes screen and key JPEG reports (`02 0c` / `02 07`). It never sends brightness, reset, lighting or keyboard input reports. Key input and keep-alive stay with Stream Deck, which is why the Stream Deck app must keep running.
- It does not contact any server, read your files or modify existing profiles.

## Build from source

Requires Windows x64 and Node.js 24 (24.15 or later).

```powershell
npm ci
npm run desktop:build   # build the player plugin and the desktop app
npm run desktop:start   # open the desktop window
npm run desktop:dist    # build the portable EXE into release/
```

`npm run plugin:build` validates and packs the plugin with Elgato's official CLI into `public/plugins/` (generated, not under version control). `npm run sample:galleon` regenerates the 720×1280 diagnostic sample, and `npm run icon:generate` regenerates the app icon `desktop/icon.ico` and the README logo `docs/logo.png`.

`npm run typecheck` and `npm run lint` check the source.

## Security and privacy

- The interface is served from the app's internal `sd100://` protocol; no local network port is opened.
- The renderer runs sandboxed with context isolation and no Node.js access, and all HTTP(S) requests are blocked. It can only ask the main process for a fixed list of actions.
- The app only reads files you open, choose or drop, and the version of the installed player plugin. Existing profiles are never changed.
- A project contains a copy of its source, and of the profile it is based on.
- The app never opens external links or new windows. Settings (language, export folder, recent files, window position) are kept in `%APPDATA%\SD100 Studio\settings.json`. That folder also holds Electron's cache and the last files handed to Stream Deck, which are removed at the next start; delete it to reset the app.
- Third-party license notices are generated at build time into `THIRD-PARTY-LICENSES.txt`, which is packed inside the app (`resources/app.asar`). The player plugin's `.streamDeckPlugin` package contains its own copy.

## Credits and license

Based on [Stream Deck GIF Background Slicer](https://github.com/sebastiansperandio/Stream-Deck-BG) by **Sebastian Sperandio** (MIT). This project is also released under the MIT License; see [`LICENSE`](LICENSE).

CORSAIR, GALLEON, Elgato and Stream Deck are trademarks of their respective owners. This project is not affiliated with or endorsed by Corsair or Elgato.
