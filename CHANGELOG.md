# Changelog

All notable changes to this project are documented in this file. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

Includes player plugin 2.2.1. **Install to keyboard** updates the plugin in Stream Deck. Profiles exported with earlier versions keep working.

### Changed

- The player plugin uses newer versions of its image and USB libraries (sharp 0.35.6 and node-hid 3.5.0). Playback works as in 2.2.0.

### Fixed

- The app could contact Google when it started: if Windows had no spelling dictionary for the display language, the built-in Chromium tried to download one. The spelling check is off now, so nothing is downloaded.

### Security

- Electron 44.13.4 includes fixes for the Chromium components that open your GIF and WebM files.
- The build tools were updated to versions without known vulnerabilities.

## [1.2.0] - 2026-12-31

SD100 Studio now works like a desktop app: one button puts the animation on the keyboard, and your work can be saved, undone and continued later. The player plugin is still 2.2.0, and profiles exported with earlier versions keep working.

### Added

- **Install to keyboard**: checks the player plugin, installs or updates it if needed and hands the profile to Stream Deck, which only asks you to confirm.
- **No plugin** under **Playback**: cuts the animation into 13 animated WebP pictures that Stream Deck plays by itself, so nothing but the profile has to be installed. The screen and keys are not kept in step this way, and the frame rate is limited to 16 fps; the player plugin remains the default.
- **Animation pages**: without the plugin, the animation can go on one or more pages of your own profile. The keys you have set up there keep their actions and titles and show their part of the animation.
- Projects: save the source, framing and profile options as a `.sd100` file and continue later. The app asks before it closes unsaved changes, and lists recent files.
- Opening another GIF or WebM keeps the profile options, asks nothing and can be undone.
- Undo and redo for every change.
- A menu bar, a context menu on the canvas and keyboard shortcuts for all commands.
- Settings for the language and the export folder, and a user guide (F1).
- The window size and position are remembered, and the taskbar shows the progress of a conversion.

### Changed

- There is no **Generate** step any more: the animation is converted when you install or export it, and only again after a change.
- One **Export…** window writes the files you choose to one folder. Existing files are never replaced.
- The plugin is exported as `GALLEON_Screen_Player_<version>.streamDeckPlugin` instead of a ZIP that has to be extracted.
- New look in dark grey and blue, with the preview in the centre and all settings on the right.
- An unreadable GIF is refused when it is opened, not only when it is converted.

### Fixed

- An animation page added to an existing profile could be left without a way back to it when keys go to the last page of that profile. It gets page navigation now.

### Removed

- The `stream_deck_gifs.zip` output. Export `screen.gif` and `keys.gif` directly.

## [1.1.0] - 2026-12-31

Adds the animation to profiles you already use, makes profiles from GIFs much smaller, and fixes the screen dropping out when you leave the animation page. Includes sync plugin 2.2.0.

**Upgrading from 1.0.0:** save **Sync plugin** from the new version and install it over the old one before you import new profiles; they do not play with older plugins. Profiles exported with 1.0.0 keep working. Generate them again only if you want the smaller size.

### Added

- **Use existing profile…**: adds the animation to a copy of a GALLEON profile you exported from Stream Deck, or replaces the SD100 Studio animation already in it. Your other pages, folders, actions and icons are kept, and the original file is never changed.
- **Profile name**: give the exported profile its own name.
- Progress and **Cancel** (or Esc) for GIF sources too, and progress while the ZIP and profile are packed.
- The plugin's settings in Stream Deck show live playback data: frame rate, dropped frames, USB write time and frames sent.
- Stream Deck's MCP server can read the same data through the plugin's read-only `get_playback_diagnostics` method.

### Changed

- Much smaller profiles from GIFs: a profile now holds the original GIF and your framing instead of several enlarged copies. A 9 MB GIF gives a profile of about 10 MB instead of 112 MB, and the animation page has less to load. WebM sources and very demanding GIFs are still embedded as a 720×1280 GIF, but only once.
- Smoother playback: frames are decoded about four times as fast in our 720×1280 test, and frames that were already shown are reused.
- GIF encoding runs in the background, so the window stays responsive, and needs less memory for GIF sources.
- When a new source cannot be opened, the current source and its outputs are kept.
- The key previews in the Stream Deck window refresh more slowly, about once a second. The keyboard itself is not affected.
- The device label was removed from the toolbar.

### Fixed

- The GALLEON's screen could disconnect for about two seconds after leaving the animation page.
- The animation did not resume after the GALLEON was disconnected and reconnected.
- **Restart synced playback** in the plugin's settings did nothing.
- When frames took too long to decode, playback could stall on one frame instead of skipping ahead.

## [1.0.0] - 2026-10-08

First release of SD100 Studio: a Windows desktop rework of [Stream Deck GIF Background Slicer](https://github.com/sebastiansperandio/Stream-Deck-BG), dedicated to the CORSAIR GALLEON 100 SD.

### Added

- Portable Windows x64 app that works fully offline, with no browser, local server or Node.js needed.
- GIF and WebM (VP8, VP9) sources of any size, with a live 720×1280 preview, *Fill & crop* / *Fit (letterbox)* framing, zoom, pan and a **Show screen and keys only** preview mask.
- WebM to GIF conversion at 10, 15, 20, 25 or 30 fps, with a progress bar and a Cancel button (Esc also cancels).
- Stream Deck profile export: the screen and all 12 keys share one timeline, the left dial navigates pages natively, and a second Functions page keeps every key free.
- `screen.gif`, `keys.gif` and `stream_deck_gifs.zip` outputs.
- Bundled sync plugin 2.0.2 (**GALLEON Screen Player** in Stream Deck), which plays the animation on the keys while the Stream Deck app does not animate key backgrounds. Its settings follow the Stream Deck app's language (English or Simplified Chinese).
- English and Simplified Chinese interface, English by default; the choice is remembered.
- Keyboard shortcuts: Ctrl+O to open a file, Ctrl+N to clear the current source and outputs, Esc to cancel a WebM conversion, and the arrow keys, +/- and 0 on the canvas for framing.

### Removed

- The web version and support for Stream Deck models other than the GALLEON 100 SD.

[Unreleased]: https://github.com/maddoxhuang/galleon-100-sd-studio/compare/v1.2.0...HEAD
[1.2.0]: https://github.com/maddoxhuang/galleon-100-sd-studio/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/maddoxhuang/galleon-100-sd-studio/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/maddoxhuang/galleon-100-sd-studio/releases/tag/v1.0.0
