// A console window alongside the app in release builds would be a bug, not a
// feature; in debug it is where the diagnostics land.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    pinlo_desktop::run();
}
