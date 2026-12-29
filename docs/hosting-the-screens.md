# Hosting Pinlo's screens outside the desktop app

Pinlo's React screens (`ui/src`) talk to their host through one interface, `PinloPlatform`
(`ui/src/platform/index.ts`). In the desktop app that is the Tauri platform (`ui/src/platform/tauri.ts`), found
on its own. Anywhere else, `platform()` refuses ("Pinlo runs in its desktop app only.") unless the page
hosting the screens hands one in first. The website's demo (pinlonotes.com/demo) does this, over the
engine built for the browser.

`<tree>` below is this repository as your page reaches it, for example through a git submodule pinned to a release.

## Handing in a platform

```ts
import { createRoot } from "react-dom/client";
import { providePlatform } from "<tree>/ui/src/platform";
import App from "<tree>/ui/src/App";
import { installTheme } from "<tree>/ui/src/store/theme";
import "<tree>/ui/src/index.css";

import { simPlatform } from "./simPlatform"; // your PinloPlatform

providePlatform(simPlatform); // 1. before anything renders
installTheme();               // 2. what ui/src/main.tsx does before its first render
createRoot(document.getElementById("root")!).render(<App />); // 3. mount
```

* **Call it once, before the screens mount.** Every later `platform()` resolves to it, and the desktop
  check is never consulted.
* **Handing in the same object again is harmless.** Handing in a different one after the screens already
  hold a platform throws ("came too late"): mounted screens would keep talking to the old one.
* **The desktop app never calls it**, so nothing changes there. Tests: `ui/src/platform/index.test.ts`.
* `ui/src/main.tsx` is the desktop app's entry (it mounts on import and reads the window roles from the
  URL). A host page writes its own entry, as above, and imports the screens it wants.
* Use `name: "web"` on the platform. Desktop-only parts of the screens (the title bar, the update
  notice, the start-up switch) check `isTauri()` and stay out of a browser tab.
* Methods a browser can't do (file pickers, folder sync, export to a file) should reject with a clear
  error; the screens already handle a failed call.

## The engine in a browser

`pinlo-core` builds for `wasm32-unknown-unknown` with its `indexeddb` feature, off by default (so the
Windows app never carries it):

```toml
# your-crate/Cargo.toml; <tree> is your checkout of this repository
[dependencies]
pinlo-core = { path = "<tree>/core", default-features = false, features = ["indexeddb"] }
```

That feature gives `pinlo_core::IndexedDbStore`, the same `NoteStore` the desktop's SQLite store is
(ADR 0005: an in-memory cache, written through to IndexedDB in the background), with the browser's clock
and randomness. Keep your crate outside any workspace (an empty `[workspace]` table), so it never joins
the app's.

The store's own checks run natively, without a browser:

```
cargo test -p pinlo-core --features indexeddb --lib
cargo test -p pinlo-core --features indexeddb --test hostile --test parity --test store --test store_indexeddb
```
