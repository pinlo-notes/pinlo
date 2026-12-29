<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/pinlo-lockup-on-dark.svg">
    <img src="assets/pinlo-lockup-on-light.svg" alt="Pinlo" height="72">
  </picture>
</p>

<p align="center"><b>Sticky notes pinned to your apps and your desktop.</b><br>
Free and open source, for Windows.</p>

<p align="center">
  <a href="https://pinlonotes.com">pinlonotes.com</a> ·
  <a href="https://github.com/pinlo-notes/pinlo/releases">Download</a> ·
  <a href="https://pinlonotes.com/support">Support Pinlo</a>
</p>

---

Pinlo keeps your notes where you work. Pin a note to the app it belongs to and it is there when you open that app;
keep a few on your desktop as small squares; open them all at once in focus mode. Checklists, pictures, reminders
that ring, tags, a PIN lock for private notes, and export to Markdown, PDF and Word.

**Your notes stay on your computer.** Pinlo has no account and no cloud. Notes travel only where you send them: a
folder you choose to sync (for example with Syncthing), backups to your own folders, and exports.

## Install

Download `Pinlo_<version>_x64-setup.exe` from [Releases](https://github.com/pinlo-notes/pinlo/releases) and run it.
It installs for your Windows user only, with no administrator prompt.

**Windows may warn "Windows protected your PC".** The beta installer is not code-signed yet, so Windows doesn't know
the publisher. Choose **More info → Run anyway**. We plan to apply for free open-source code
signing once this first release is out.

Made and tested on Windows 11, 64-bit. Windows 10 should work but is untested. Pinlo uses Microsoft Edge WebView2, which
Windows 11 already has; the installer fetches it if it is missing.

## Privacy

Pinlo sends nothing about you or your notes anywhere. The one network request it makes is optional: once a day it
reads `https://pinlonotes.com/version.json` to tell you when a newer version is out. Turn it off in
**Settings → About → Check for new versions**.

If Pinlo crashes, it writes a short report into its own folder (no note text) and offers it to you on the next start.
It goes only where you send it.

## Build from source

You need [Rust](https://rustup.rs) (1.88 or newer), [Node.js](https://nodejs.org) 20 or newer, and the
[Tauri prerequisites for Windows](https://v2.tauri.app/start/prerequisites/) (the Microsoft C++ Build Tools and WebView2).

```powershell
cargo install tauri-cli --version "^2" --locked
cd ui
npm ci
cd ..\desktop\src-tauri
cargo tauri build
```

The installer lands in `target\release\bundle\nsis\`. For development, `cargo tauri dev` runs Pinlo against Vite's dev
server. A build made from a cargo build folder never turns on "start with Windows" by itself and names its start-up
entry `Pinlo (dev)`, so it can sit beside an installed Pinlo.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the layout, the tests and what is in scope.

## Support Pinlo

Pinlo is free, with nothing held back. If it helps you, you can support its development on
[Patreon](https://pinlonotes.com/support): any amount, once or monthly. Supporters get nothing extra; it pays for time.

## Licence

[MIT](LICENSE). The fonts in `core/assets/fonts`, `platform/fonts` and `ui/public/fonts` keep their own open
licences (the SIL Open Font Licence, and DejaVu's), in the licence files beside them.
