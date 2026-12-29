# Contributing to Pinlo

Thank you for looking. Pinlo is a small project run by one person, so please open an issue to talk about anything
larger than a fix before you write it.

## In scope

* Bugs, crashes, accessibility and contrast problems, and anything that makes Windows behave badly.
* Small improvements to what is already there.

**Not in scope for now:** other operating systems, a browser version, accounts, a cloud, telemetry or anything else that
sends data off the machine. Pinlo keeps everything local; that is the product.

## Layout

| Folder | What it is |
|---|---|
| `core/` | The notes engine: the model, the SQLite store, search, reminders, sync, backups and export. No UI, no OS calls. |
| `platform/` | Windows: foreground-app detection, the native overlay and drawer (Win32 and Direct2D), notifications, sounds. |
| `desktop/src-tauri/` | The Tauri app: windows, the tray, hotkeys, and the IPC commands the interface calls (`desktop/ipc-contract.json`). |
| `ui/` | The main window's interface: React and TypeScript, built with Vite. |

The code cites a few design decisions by number (ADR 0001 and so on): [docs/decisions.md](docs/decisions.md) says what
each one is. Drawings it mentions under `References/` are not part of this repository.

## Before you open a pull request

```powershell
node scripts/check-names.mjs
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
cd ui
npm run typecheck
npm run lint
npx vitest run
npm run build
```

All of it must pass; the same runs on every pull request. Update tests rather than deleting them, and never raise a
timeout to make one pass.

Three things to keep in mind:

* **Nothing leaves the computer.** A change that adds a network request, a dependency or a new permission needs an
  issue first.
* **`core` also runs in a browser**, for the demo on pinlonotes.com ([how](docs/hosting-the-screens.md)). CI builds it for
  WebAssembly.
* **A new IPC command** goes in `desktop/ipc-contract.json` too; a test checks both sides agree.

## Code of conduct

Be kind and assume good intent. Harassment of any kind gets you removed from the project.
