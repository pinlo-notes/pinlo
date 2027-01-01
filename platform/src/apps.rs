//! The apps installed on this machine, for "Attach to…"
//! ("a better app list … how Steam gets the app list ready").
//!
//! Steam's "Add a Non-Steam Game" lists the Start Menu's shortcuts, each
//! resolved to its .exe, with the app's icon. That misses the apps Windows 11
//! ships as packages (Notepad, Paint, Calculator, Terminal): they have no
//! shortcut file. So this reads what the Start menu's own "All apps" list
//! reads, `shell:AppsFolder`, which holds both: a shortcut's target .exe, or
//! for a packaged app the `Executable` its manifest names. Uninstallers, help
//! files and links are left out, each .exe is listed once, A–Z.
//!
//! The target is the .exe's file name, as foreground detection names the
//! app in front (`code.exe`, `CalculatorApp.exe`), so a note attached from
//! this list floats when that app comes to the front.

use serde::Serialize;

/// One installed app: what the Start menu calls it, its .exe, and its icon
/// as a `data:` URL (a 32 px BMP), when one could be read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct InstalledApp {
    pub name: String,
    pub exe: String,
    pub icon: Option<String>,
}

/// The installed apps, A–Z; empty where the platform has no such list.
pub fn installed_apps() -> Vec<InstalledApp> {
    #[cfg(windows)]
    {
        windows_impl::read().unwrap_or_default()
    }
}

/// The file name of a path (`C:\x\Code.exe` → `Code.exe`).
pub fn exe_name(path: &str) -> &str {
    path.rsplit(['\\', '/']).next().unwrap_or(path)
}

/// The executable a package manifest names for the application `app_id`,
/// as a file name (`PaintApp\mspaint.exe` → `mspaint.exe`). `None` for an
/// entry with no executable (a web app) or a build-time placeholder.
pub fn manifest_executable(manifest: &str, app_id: &str) -> Option<String> {
    let mut rest = manifest;
    while let Some(start) = rest.find("<Application ") {
        let tag_end = rest[start..].find('>')? + start;
        let tag = &rest[start..tag_end];
        if attribute(tag, "Id").is_some_and(|id| id.eq_ignore_ascii_case(app_id)) {
            let exe = attribute(tag, "Executable")?;
            if exe.contains('$') || !exe.to_ascii_lowercase().ends_with(".exe") {
                return None;
            }
            return Some(exe_name(exe).to_string());
        }
        rest = &rest[tag_end..];
    }
    None
}

fn attribute<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let key = format!(" {name}=\"");
    let start = tag.find(&key)? + key.len();
    let end = tag[start..].find('"')? + start;
    Some(&tag[start..end])
}

/// System entries the Start menu lists under an id rather than a path.
pub fn known_system_exe(app_id: &str) -> Option<&'static str> {
    match app_id {
        "Microsoft.Windows.Explorer" => Some("explorer.exe"),
        _ => None,
    }
}

/// Whether a Start menu entry is something other than an app to work in:
/// an uninstaller, help, a readme, a link to a website.
pub fn is_noise(name: &str, exe: &str) -> bool {
    let name = name.to_ascii_lowercase();
    let exe = exe.to_ascii_lowercase();
    const WORDS: [&str; 10] = [
        "uninstall",
        "readme",
        "read me",
        "help",
        "documentation",
        "release notes",
        "website",
        "license",
        "manual",
        "changelog",
    ];
    WORDS.iter().any(|word| name.contains(word))
        || exe.starts_with("unins")
        || matches!(
            exe.as_str(),
            "uninstall.exe" | "msiexec.exe" | "rundll32.exe" | "hh.exe" | "update.exe"
        )
}

/// The entries as the list shows them: noise dropped, each .exe once, A–Z
/// by name without regard to case.
///
/// Several entries can share an .exe — "Anaconda Prompt" and "Command
/// Prompt" are both `cmd.exe`, a folder shortcut opens `explorer.exe` —
/// and only one can name it. The one kept is the entry whose name holds the
/// .exe's own name ("File Explorer" for `explorer.exe`), else the shorter
/// name ("Command Prompt").
pub fn tidy(entries: Vec<InstalledApp>) -> Vec<InstalledApp> {
    let mut best: std::collections::HashMap<String, InstalledApp> =
        std::collections::HashMap::new();
    for app in entries {
        if app.name.trim().is_empty() || is_noise(&app.name, &app.exe) {
            continue;
        }
        let key = app.exe.to_ascii_lowercase();
        match best.get(&key) {
            Some(kept) if rank(kept) <= rank(&app) => {}
            _ => {
                best.insert(key, app);
            }
        }
    }
    let mut apps: Vec<InstalledApp> = best.into_values().collect();
    apps.sort_by_key(|app| app.name.to_lowercase());
    apps
}

/// Lower is better: a name holding the .exe's stem first, then shorter.
fn rank(app: &InstalledApp) -> (bool, usize, String) {
    let stem = app.exe.to_ascii_lowercase();
    let stem = stem.trim_end_matches(".exe").replace([' ', '-', '_'], "");
    let name = app.name.to_lowercase().replace([' ', '-', '_'], "");
    (
        !name.contains(&stem),
        app.name.chars().count(),
        app.name.to_lowercase(),
    )
}

/// Standard base64, for the icons' `data:` URLs.
pub fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = (b[0] as u32) << 16 | (b[1] as u32) << 8 | b[2] as u32;
        out.push(ABC[(n >> 18) as usize & 63] as char);
        out.push(ABC[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            ABC[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            ABC[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

/// A 32-bit BMP with an alpha channel (a BITMAPV5 header, so the webview
/// keeps the transparency), from bottom-up BGRA rows with straight alpha.
pub fn bmp(width: u32, height: u32, bgra_bottom_up: &[u8]) -> Vec<u8> {
    const FILE_HEADER: u32 = 14;
    const INFO_HEADER: u32 = 124;
    let data = bgra_bottom_up.len() as u32;
    let mut out = Vec::with_capacity((FILE_HEADER + INFO_HEADER + data) as usize);
    let u16le = |out: &mut Vec<u8>, v: u16| out.extend_from_slice(&v.to_le_bytes());
    let u32le = |out: &mut Vec<u8>, v: u32| out.extend_from_slice(&v.to_le_bytes());
    out.extend_from_slice(b"BM");
    u32le(&mut out, FILE_HEADER + INFO_HEADER + data);
    u32le(&mut out, 0);
    u32le(&mut out, FILE_HEADER + INFO_HEADER);
    u32le(&mut out, INFO_HEADER);
    u32le(&mut out, width);
    u32le(&mut out, height);
    u16le(&mut out, 1); // planes
    u16le(&mut out, 32); // bits per pixel
    u32le(&mut out, 3); // BI_BITFIELDS
    u32le(&mut out, data);
    u32le(&mut out, 2835); // 72 dpi
    u32le(&mut out, 2835);
    u32le(&mut out, 0);
    u32le(&mut out, 0);
    u32le(&mut out, 0x00FF_0000); // red
    u32le(&mut out, 0x0000_FF00); // green
    u32le(&mut out, 0x0000_00FF); // blue
    u32le(&mut out, 0xFF00_0000); // alpha
    out.extend_from_slice(b"BGRs"); // LCS_sRGB, stored little-endian
    out.extend_from_slice(&[0u8; 36]); // endpoints
    u32le(&mut out, 0);
    u32le(&mut out, 0);
    u32le(&mut out, 0); // gamma
    u32le(&mut out, 4); // LCS_GM_IMAGES
    u32le(&mut out, 0);
    u32le(&mut out, 0);
    u32le(&mut out, 0); // reserved
    out.extend_from_slice(bgra_bottom_up);
    out
}

#[cfg(windows)]
mod windows_impl {
    use super::{base64, bmp, exe_name, known_system_exe, manifest_executable, tidy, InstalledApp};

    use windows::core::{w, Interface, PCWSTR, PWSTR};
    use windows::Win32::Foundation::SIZE;
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, ReleaseDC, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
        DIB_RGB_COLORS, HBITMAP,
    };
    use windows::Win32::System::Com::{
        CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::PropertiesSystem::{PSGetPropertyKeyFromName, PROPERTYKEY};
    use windows::Win32::UI::Shell::{
        BHID_EnumItems, IEnumShellItems, IShellItem, IShellItem2, IShellItemImageFactory,
        SHCreateItemFromParsingName, SIGDN_NORMALDISPLAY, SIGDN_PARENTRELATIVEPARSING,
        SIIGBF_ICONONLY,
    };

    const ICON: i32 = 32;

    pub fn read() -> windows::core::Result<Vec<InstalledApp>> {
        // Its own apartment: this runs on a worker thread, never the UI's.
        let initialised = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok();
        let result = enumerate();
        if initialised {
            unsafe { CoUninitialize() };
        }
        result.map(tidy)
    }

    fn enumerate() -> windows::core::Result<Vec<InstalledApp>> {
        let folder: IShellItem =
            unsafe { SHCreateItemFromParsingName(w!("shell:AppsFolder"), None)? };
        let items: IEnumShellItems = unsafe { folder.BindToHandler(None, &BHID_EnumItems)? };
        let link_target = key("System.Link.TargetParsingPath");
        let install_path = key("System.AppUserModel.PackageInstallPath");

        let mut apps = Vec::new();
        loop {
            let mut next = [None];
            let mut fetched = 0u32;
            let _ = unsafe { items.Next(&mut next, Some(&mut fetched)) };
            if fetched == 0 {
                break;
            }
            let Some(item) = next[0].take() else { break };
            let Some(name) = display(&item, SIGDN_NORMALDISPLAY) else {
                continue;
            };
            let id = display(&item, SIGDN_PARENTRELATIVEPARSING).unwrap_or_default();
            let item2 = item.cast::<IShellItem2>().ok();
            let string = |key: &Option<PROPERTYKEY>| -> Option<String> {
                let (item2, key) = (item2.as_ref()?, key.as_ref()?);
                let value = unsafe { item2.GetString(key) }.ok()?;
                Some(take(value))
            };

            let exe = if let Some(target) = string(&link_target).filter(|t| is_exe(t)) {
                Some(exe_name(&target).to_string())
            } else if let Some((_, app_id)) = id.split_once('!') {
                // A packaged app: its id is "<family>!<app>"; the manifest
                // in its install folder names the executable.
                string(&install_path).and_then(|folder| {
                    let manifest =
                        std::fs::read_to_string(format!("{folder}\\AppxManifest.xml")).ok()?;
                    manifest_executable(&manifest, app_id)
                })
            } else if is_exe(&id) {
                Some(exe_name(&id).to_string())
            } else {
                known_system_exe(&id).map(str::to_string)
            };
            let Some(exe) = exe else { continue };
            apps.push(InstalledApp {
                name,
                exe,
                icon: icon(&item),
            });
        }
        Ok(apps)
    }

    fn is_exe(path: &str) -> bool {
        path.to_ascii_lowercase().ends_with(".exe")
    }

    fn key(name: &str) -> Option<PROPERTYKEY> {
        let wide: Vec<u16> = name.encode_utf16().chain(Some(0)).collect();
        let mut key = PROPERTYKEY::default();
        unsafe { PSGetPropertyKeyFromName(PCWSTR(wide.as_ptr()), &mut key) }.ok()?;
        Some(key)
    }

    fn display(item: &IShellItem, kind: windows::Win32::UI::Shell::SIGDN) -> Option<String> {
        let value = unsafe { item.GetDisplayName(kind) }.ok()?;
        Some(take(value))
    }

    /// A shell-allocated string, read and freed.
    fn take(value: PWSTR) -> String {
        let text = unsafe { value.to_string() }.unwrap_or_default();
        unsafe { CoTaskMemFree(Some(value.0 as *const _)) };
        text
    }

    /// The item's icon as a `data:` URL: the shell's 32 px image, read as
    /// premultiplied BGRA and written as a BMP with straight alpha.
    fn icon(item: &IShellItem) -> Option<String> {
        let factory = item.cast::<IShellItemImageFactory>().ok()?;
        let bitmap =
            unsafe { factory.GetImage(SIZE { cx: ICON, cy: ICON }, SIIGBF_ICONONLY) }.ok()?;
        let pixels = read_bitmap(bitmap);
        unsafe {
            let _ = DeleteObject(bitmap);
        }
        let mut pixels = pixels?;
        for px in pixels.as_chunks_mut::<4>().0 {
            let a = px[3] as u32;
            if a > 0 && a < 255 {
                for c in &mut px[..3] {
                    *c = ((*c as u32 * 255 + a / 2) / a).min(255) as u8;
                }
            }
        }
        Some(format!(
            "data:image/bmp;base64,{}",
            base64(&bmp(ICON as u32, ICON as u32, &pixels))
        ))
    }

    /// The bitmap's pixels as bottom-up BGRA rows.
    fn read_bitmap(bitmap: HBITMAP) -> Option<Vec<u8>> {
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: ICON,
                biHeight: ICON,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut pixels = vec![0u8; (ICON * ICON * 4) as usize];
        unsafe {
            let dc = GetDC(None);
            let lines = GetDIBits(
                dc,
                bitmap,
                0,
                ICON as u32,
                Some(pixels.as_mut_ptr().cast()),
                &mut info,
                DIB_RGB_COLORS,
            );
            ReleaseDC(None, dc);
            (lines == ICON).then_some(pixels)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(name: &str, exe: &str) -> InstalledApp {
        InstalledApp {
            name: name.into(),
            exe: exe.into(),
            icon: None,
        }
    }

    #[test]
    fn a_packaged_apps_executable_comes_from_its_manifest() {
        let manifest = r#"<Package><Applications>
            <Application Id="App" Executable="PaintApp\mspaint.exe" EntryPoint="Windows.FullTrustApplication">
            <uap:VisualElements DisplayName="Paint"/></Application>
            <Application Id="Other" Executable="other.exe"></Application>
            </Applications></Package>"#;
        assert_eq!(
            manifest_executable(manifest, "App").as_deref(),
            Some("mspaint.exe")
        );
        assert_eq!(
            manifest_executable(manifest, "other").as_deref(),
            Some("other.exe")
        );
        assert_eq!(manifest_executable(manifest, "Missing"), None);
        // A web app has no executable; a placeholder is not one.
        assert_eq!(
            manifest_executable(r#"<Application Id="App" StartPage="x.html">"#, "App"),
            None
        );
        assert_eq!(
            manifest_executable(
                r#"<Application Id="App" Executable="$targetnametoken$.exe">"#,
                "App"
            ),
            None
        );
    }

    #[test]
    fn uninstallers_help_and_links_are_left_out() {
        assert!(is_noise("Uninstall Steam", "uninstall.exe"));
        assert!(is_noise("Krita", "unins000.exe"));
        assert!(is_noise("Python 3.12 Manuals", "hh.exe"));
        assert!(is_noise("VLC Website", "msedge.exe"));
        assert!(!is_noise("Visual Studio Code", "Code.exe"));
        assert!(!is_noise("Notepad", "Notepad.exe"));
    }

    #[test]
    fn each_exe_is_listed_once_a_to_z() {
        let apps = tidy(vec![
            app("paint", "mspaint.exe"),
            app("Calculator", "CalculatorApp.exe"),
            app("Uninstall Foo", "unins000.exe"),
            app("Paint (duplicate)", "MSPAINT.EXE"),
            app("  ", "blank.exe"),
            app("Notepad", "Notepad.exe"),
        ]);
        let names: Vec<_> = apps.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(names, ["Calculator", "Notepad", "paint"]);
    }

    #[test]
    fn a_shared_exe_keeps_the_name_that_is_the_app() {
        let apps = tidy(vec![
            app("Windows Software Development Kit", "explorer.exe"),
            app("File Explorer", "explorer.exe"),
            app("Anaconda Prompt", "cmd.exe"),
            app("Command Prompt", "cmd.exe"),
            app("Anaconda PowerShell Prompt", "powershell.exe"),
            app("Windows PowerShell", "powershell.exe"),
        ]);
        let names: Vec<_> = apps.iter().map(|a| a.name.as_str()).collect();
        assert_eq!(
            names,
            ["Command Prompt", "File Explorer", "Windows PowerShell"]
        );
    }

    #[test]
    fn base64_matches_the_standard_alphabet() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn a_bmp_carries_its_size_and_an_alpha_mask() {
        let data = bmp(2, 1, &[1, 2, 3, 4, 5, 6, 7, 8]);
        assert_eq!(&data[..2], b"BM");
        assert_eq!(
            u32::from_le_bytes(data[2..6].try_into().unwrap()) as usize,
            data.len()
        );
        assert_eq!(u32::from_le_bytes(data[10..14].try_into().unwrap()), 138);
        assert_eq!(u32::from_le_bytes(data[18..22].try_into().unwrap()), 2);
        assert_eq!(
            u32::from_le_bytes(data[66..70].try_into().unwrap()),
            0xFF00_0000
        );
        assert_eq!(&data[138..], &[1, 2, 3, 4, 5, 6, 7, 8]);
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "reads this machine's Start menu; run by hand"]
    fn this_machine_lists_its_apps() {
        let apps = installed_apps();
        for app in &apps {
            println!("{:40} {:30} icon={}", app.name, app.exe, app.icon.is_some());
        }
        assert!(!apps.is_empty());
    }
}

/// Whether `url` may be handed to the system to open: a
/// web page or an email address, nothing that would run a program or open a
/// local file.
pub fn is_openable_url(url: &str) -> bool {
    let url = url.trim();
    let lower = url.to_ascii_lowercase();
    let scheme_ok = lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("mailto:");
    scheme_ok && !url.chars().any(|c| c.is_control() || c == '"') && url.len() <= 2048
}

/// Opens `url` in the default browser (or mail app), if it is one
/// [`is_openable_url`] allows.
pub fn open_url(url: &str) -> Result<(), String> {
    if !is_openable_url(url) {
        return Err(format!("not a web or email link: {url}"));
    }
    #[cfg(windows)]
    {
        use windows::core::{w, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let wide: Vec<u16> = url.trim().encode_utf16().chain(Some(0)).collect();
        let result = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                PCWSTR(wide.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            )
        };
        // ShellExecute reports success as a value above 32.
        if result.0 as isize > 32 {
            Ok(())
        } else {
            Err(format!("Windows could not open {url}"))
        }
    }
}

/// Opens Notepad, for the guide's step about notes in apps.
///
/// As the Start menu does, by its app id: where Notepad is a Store app
/// (Windows 11), starting `notepad.exe` by name can fail with "Microsoft.UI.
/// Windowing.Core.dll was not found", and Windows still reports success. The
/// plain program is for where there is no such app.
pub fn open_notepad() -> Result<(), String> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::System::Com::{
        CoAllowSetForegroundWindow, CoCreateInstance, CLSCTX_LOCAL_SERVER,
    };
    use windows::Win32::UI::Shell::{
        ApplicationActivationManager, IApplicationActivationManager, ShellExecuteW, AO_NONE,
    };
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let activated = unsafe {
        CoCreateInstance::<_, IApplicationActivationManager>(
            &ApplicationActivationManager,
            None,
            CLSCTX_LOCAL_SERVER,
        )
        .and_then(|apps| {
            // Lets Notepad come to the front; without it, it opens behind.
            let _ = CoAllowSetForegroundWindow(&apps, None);
            apps.ActivateApplication(
                w!("Microsoft.WindowsNotepad_8wekyb3d8bbwe!App"),
                PCWSTR::null(),
                AO_NONE,
            )
        })
    };
    if activated.is_ok() {
        return Ok(());
    }
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            w!("notepad.exe"),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    // ShellExecute reports success as a value above 32.
    if result.0 as isize > 32 {
        Ok(())
    } else {
        Err("Windows could not open Notepad.".into())
    }
}

/// Opens a folder in the system's file manager (Settings → Backup's Open
/// folder). Only a folder that exists.
pub fn open_folder(path: &std::path::Path) -> Result<(), String> {
    if !path.is_dir() {
        return Err(format!("{} isn't a folder.", path.display()));
    }
    #[cfg(windows)]
    {
        use windows::core::{w, PCWSTR};
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let wide: Vec<u16> = path
            .as_os_str()
            .to_string_lossy()
            .encode_utf16()
            .chain(Some(0))
            .collect();
        let result = unsafe {
            ShellExecuteW(
                None,
                w!("open"),
                PCWSTR(wide.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            )
        };
        if result.0 as isize > 32 {
            Ok(())
        } else {
            Err(format!("Windows could not open {}", path.display()))
        }
    }
}

/// Opens the system's file manager on the folder holding `path`, with that
/// file selected (Settings → Folder sync's Show in folder). Only a
/// file that exists.
pub fn reveal_file(path: &std::path::Path) -> Result<(), String> {
    if !path.is_file() {
        return Err(format!("{} isn't there any more.", path.display()));
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Explorer reads `/select,"<path>"` as one argument, quotes and all,
        // which Rust's own quoting would break; a path can't hold a quote.
        std::process::Command::new("explorer.exe")
            .raw_arg(format!("/select,\"{}\"", path.display()))
            .spawn()
            .map(|_| ())
            .map_err(|_| format!("Windows could not show {}", path.display()))
    }
}

#[cfg(test)]
mod url_tests {
    use super::is_openable_url;

    #[test]
    fn only_web_and_email_links_are_opened() {
        assert!(is_openable_url(
            "https://github.com/pinlo-notes/pinlo/issues/42"
        ));
        assert!(is_openable_url("http://example.com"));
        assert!(is_openable_url("mailto:someone@example.com"));
        assert!(!is_openable_url("file:///C:/Windows/System32/calc.exe"));
        assert!(!is_openable_url(r"C:\Windows\notepad.exe"));
        assert!(!is_openable_url("javascript:alert(1)"));
        assert!(!is_openable_url("ms-settings:"));
        assert!(!is_openable_url("https://x.com/\"&calc"));
        assert!(!is_openable_url(""));
    }
}
