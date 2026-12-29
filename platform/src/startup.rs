//! Windows' start-up entries. The installed Pinlo and a build made
//! for development or testing must not share one entry under the Run key, or
//! whichever turned it on last starts at sign-in.

use std::path::Path;

/// The Run key, under `HKEY_CURRENT_USER`.
pub const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// Where Task Manager keeps each entry's on/off, under `HKEY_CURRENT_USER`.
pub const APPROVED_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

/// Whether the Run value `command` starts `exe`. The entry is the program's
/// path, quoted or not, then its arguments.
pub fn starts(command: &str, exe: &Path) -> bool {
    let command = command.trim_start().to_lowercase();
    let command = command.strip_prefix('"').unwrap_or(&command);
    let exe = exe.display().to_string().to_lowercase();
    command
        .strip_prefix(&exe)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with([' ', '"']))
}

/// Renames the entry `from` to `to`, its Task Manager on/off with it, but only
/// when it starts `exe`: another copy's entry is left alone. Says whether it
/// moved. `run` and `approved` are [`RUN_KEY`] and [`APPROVED_KEY`] outside
/// tests.
#[cfg(windows)]
pub fn rename_own_entry(
    run: &str,
    approved: &str,
    from: &str,
    to: &str,
    exe: &Path,
) -> Result<bool, String> {
    let Some(command) = registry::read(run, from) else {
        return Ok(false);
    };
    if !starts(&command.text(), exe) {
        return Ok(false);
    }
    registry::write(run, to, &command)?;
    if let Some(switch) = registry::read(approved, from) {
        registry::write(approved, to, &switch)?;
        registry::delete(approved, from)?;
    }
    registry::delete(run, from)?;
    Ok(true)
}

#[cfg(windows)]
mod registry {
    use windows::core::HSTRING;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
        HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SAM_FLAGS, REG_VALUE_TYPE,
    };

    /// A value as the registry holds it: its type and bytes.
    pub struct Value {
        kind: REG_VALUE_TYPE,
        bytes: Vec<u8>,
    }

    impl Value {
        /// A string value's text, without its terminating NUL.
        pub fn text(&self) -> String {
            let wide: Vec<u16> = self
                .bytes
                .chunks_exact(2)
                .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
                .take_while(|unit| *unit != 0)
                .collect();
            String::from_utf16_lossy(&wide)
        }
    }

    fn open(path: &str, access: REG_SAM_FLAGS) -> Option<HKEY> {
        let mut key = HKEY::default();
        let status =
            unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, &HSTRING::from(path), 0, access, &mut key) };
        status.is_ok().then_some(key)
    }

    fn close(key: HKEY) {
        unsafe {
            let _ = RegCloseKey(key);
        }
    }

    pub fn read(path: &str, name: &str) -> Option<Value> {
        let key = open(path, KEY_QUERY_VALUE)?;
        let name = HSTRING::from(name);
        let mut kind = REG_VALUE_TYPE::default();
        let mut size = 0u32;
        let mut status =
            unsafe { RegQueryValueExW(key, &name, None, Some(&mut kind), None, Some(&mut size)) };
        let mut bytes = vec![0u8; size as usize];
        if status.is_ok() {
            status = unsafe {
                RegQueryValueExW(
                    key,
                    &name,
                    None,
                    Some(&mut kind),
                    Some(bytes.as_mut_ptr()),
                    Some(&mut size),
                )
            };
        }
        close(key);
        status.is_ok().then(|| {
            bytes.truncate(size as usize);
            Value { kind, bytes }
        })
    }

    pub fn write(path: &str, name: &str, value: &Value) -> Result<(), String> {
        let key = open(path, KEY_SET_VALUE).ok_or_else(|| format!("could not open {path}"))?;
        let status =
            unsafe { RegSetValueExW(key, &HSTRING::from(name), 0, value.kind, Some(&value.bytes)) };
        close(key);
        status
            .is_ok()
            .then_some(())
            .ok_or_else(|| format!("could not write {name}: {status:?}"))
    }

    pub fn delete(path: &str, name: &str) -> Result<(), String> {
        let key = open(path, KEY_SET_VALUE).ok_or_else(|| format!("could not open {path}"))?;
        let status = unsafe { RegDeleteValueW(key, &HSTRING::from(name)) };
        close(key);
        status
            .is_ok()
            .then_some(())
            .ok_or_else(|| format!("could not remove {name}: {status:?}"))
    }
}

#[cfg(test)]
mod tests {
    use super::starts;
    use std::path::Path;

    #[test]
    fn an_entry_starts_only_its_own_program() {
        let exe = Path::new(r"C:\Users\Ann Lee\Pinlo\target\release\pinlo-desktop.exe");
        let own = r"C:\Users\Ann Lee\Pinlo\target\release\pinlo-desktop.exe --ambient";
        assert!(starts(own, exe));
        assert!(starts(&own.to_uppercase(), exe));
        assert!(starts(
            r#""C:\Users\Ann Lee\Pinlo\target\release\pinlo-desktop.exe" --ambient"#,
            exe
        ));
        assert!(!starts(
            r"C:\Users\Ann Lee\Pinlo\target-m7\release\pinlo-desktop.exe --ambient",
            exe
        ));
        assert!(!starts(
            r"C:\Users\Ann Lee\Pinlo\target\release\pinlo-desktop.exe.old",
            exe
        ));
        assert!(!starts("", exe));
    }

    /// Against a key of this test's own, never the real Run key.
    #[cfg(windows)]
    #[test]
    fn only_this_programs_entry_moves() {
        use super::{registry, rename_own_entry};
        use windows::core::HSTRING;
        use windows::Win32::System::Registry::{
            RegCloseKey, RegCreateKeyW, RegDeleteTreeW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
            REG_BINARY, REG_SZ,
        };

        let root = format!(r"Software\PinloTest-{}", std::process::id());
        let run = format!(r"{root}\Run");
        let approved = format!(r"{root}\Approved");
        let put = |path: &str, name: &str, kind, bytes: &[u8]| {
            let mut key = HKEY::default();
            unsafe {
                RegCreateKeyW(HKEY_CURRENT_USER, &HSTRING::from(path), &mut key)
                    .ok()
                    .unwrap();
                RegSetValueExW(key, &HSTRING::from(name), 0, kind, Some(bytes))
                    .ok()
                    .unwrap();
                let _ = RegCloseKey(key);
            }
        };
        let wide = |text: &str| -> Vec<u8> {
            text.encode_utf16()
                .chain(std::iter::once(0))
                .flat_map(u16::to_le_bytes)
                .collect()
        };
        let exe = Path::new(r"C:\dev\pinlo-desktop.exe");
        let off = [3u8, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8];
        put(&run, "Other", REG_SZ, &wide(r"C:\other.exe"));
        put(
            &run,
            "Pinlo",
            REG_SZ,
            &wide(r"C:\installed\pinlo-desktop.exe --ambient"),
        );
        put(&approved, "Pinlo", REG_BINARY, &off);

        let another = rename_own_entry(&run, &approved, "Pinlo", "Pinlo (dev)", exe);
        assert_eq!(another, Ok(false), "another copy's entry stays");
        assert!(registry::read(&run, "Pinlo (dev)").is_none());

        put(
            &run,
            "Pinlo",
            REG_SZ,
            &wide(r"C:\dev\pinlo-desktop.exe --ambient"),
        );
        let own = rename_own_entry(&run, &approved, "Pinlo", "Pinlo (dev)", exe);
        let moved = registry::read(&run, "Pinlo (dev)").map(|value| value.text());
        let left = registry::read(&run, "Pinlo").is_some();
        let switch_left = registry::read(&approved, "Pinlo").is_some();
        let switch_moved = registry::read(&approved, "Pinlo (dev)").is_some();
        unsafe {
            let _ = RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(root));
        }

        assert_eq!(own, Ok(true));
        assert_eq!(
            moved.as_deref(),
            Some(r"C:\dev\pinlo-desktop.exe --ambient")
        );
        assert!(!left, "the old name is gone");
        assert!(
            !switch_left && switch_moved,
            "off in Task Manager stays off"
        );
    }
}
