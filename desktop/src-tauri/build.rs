fn main() {
    embed_test_manifest();
    // tauri-build puts icon.ico into the exe but does not tell Cargo, so a
    // new icon left the old one in the exe until something else re-ran this
    // (the taskbar showed the old dark-tiled icon).
    println!("cargo:rerun-if-changed=icons/icon.ico");
    tauri_build::build()
}

/// Gives integration-test binaries the ComCtl32 v6 dependency the app itself
/// gets from `tauri-build`.
///
/// Without it, any test that constructs a `tauri::App` dies at load time with
/// STATUS_ENTRYPOINT_NOT_FOUND: Tauri's default `common-controls-v6` feature
/// imports functions that live only in the side-by-side v6 assembly, and a
/// binary with no manifest gets the v5 ComCtl32 from `system32`, which does not
/// export them. `tauri-build` embeds a manifest into bins only.
#[cfg(windows)]
fn embed_test_manifest() {
    let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("common-controls-v6.manifest");

    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rustc-link-arg-tests=/MANIFEST:EMBED");
    println!(
        "cargo:rustc-link-arg-tests=/MANIFESTINPUT:{}",
        manifest.display()
    );
}
