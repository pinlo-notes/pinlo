//! What a crash report says about the system.

/// Windows' build number ("26200"), or `None` elsewhere or when it can't be
/// read.
#[cfg(windows)]
pub fn windows_build() -> Option<String> {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};

    let mut wide = [0u16; 32];
    let mut size = std::mem::size_of_val(&wide) as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            w!("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"),
            w!("CurrentBuildNumber"),
            RRF_RT_REG_SZ,
            None,
            Some(wide.as_mut_ptr().cast()),
            Some(&mut size),
        )
    };
    status.is_ok().then(|| {
        let end = wide
            .iter()
            .position(|unit| *unit == 0)
            .unwrap_or(wide.len());
        String::from_utf16_lossy(&wide[..end])
    })
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn this_windows_says_its_build() {
        let build = super::windows_build().expect("a build number");
        assert!(build.parse::<u32>().is_ok(), "{build}");
    }
}
