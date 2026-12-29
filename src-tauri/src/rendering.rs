use std::ffi::OsString;

// 在创建任何 WebView 之前设置，仅影响本进程及子进程。
pub fn configure() {
    const KEY: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";
    let hardware = std::env::var_os("DAILYTASK_HARDWARE_ACCELERATION").as_deref()
        == Some(std::ffi::OsStr::new("1"));
    let existing = std::env::var_os(KEY).unwrap_or_default();
    let args = browser_args(existing, hardware);
    if !args.is_empty() {
        std::env::set_var(KEY, args);
    }
}

fn browser_args(mut existing: OsString, hardware: bool) -> OsString {
    if !hardware {
        if !existing.is_empty() {
            existing.push(" ");
        }
        existing.push("--disable-gpu");
    }
    existing
}

#[test]
fn defaults_to_software_and_preserves_launch_options() {
    assert_eq!(browser_args(OsString::new(), false), "--disable-gpu");
    let args = OsString::from("--lang=zh-CN");
    assert_eq!(
        browser_args(args.clone(), false),
        "--lang=zh-CN --disable-gpu"
    );
    assert_eq!(browser_args(args.clone(), true), args);
}
