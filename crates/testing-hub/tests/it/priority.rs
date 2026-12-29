//! A run of these tests that was started at a low CPU priority goes on at normal once its first request is sent, before
//! a hub starts an engine for one. Under Windows a BelowNormal Neovim got no CPU on a loaded machine: 18 tests of this
//! program failed so in one run, the same ones passed at normal priority in 57 s (2026-12-29).

#[cfg(windows)]
use {crate::common, std::time::Duration, test_priority::Class};

/// The variable that makes [`the_side_started_lower`] do something.
#[cfg(windows)]
const STARTED_LOWER: &str = "TESTING_HUB_TEST_STARTED_LOWER";

/// The side of [`a_program_started_below_normal_raises_itself_with_its_first_request`], in a program of its own.
#[cfg(windows)]
#[tokio::test]
async fn the_side_started_lower() {
    if std::env::var_os(STARTED_LOWER).is_none() {
        return;
    }
    assert_eq!(test_priority::current().unwrap(), Class::BelowNormal);
    let addr = crate::patience::slow_server(Duration::ZERO).await;
    let bytes = appkit_testkit::wire::request("GET", "/", &[("Host", "127.0.0.1")], b"");
    assert_eq!(common::send(addr, bytes).await.status, 200);
    assert_eq!(test_priority::current().unwrap(), Class::Normal);
}

#[cfg(windows)]
#[test]
fn a_program_started_below_normal_raises_itself_with_its_first_request() {
    use std::os::windows::process::CommandExt;
    const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x4000;
    let module = module_path!().split_once("::").unwrap().1;
    let side = format!("{module}::the_side_started_lower");
    let out = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", side.as_str(), "--nocapture"])
        .env(STARTED_LOWER, "1")
        .creation_flags(BELOW_NORMAL_PRIORITY_CLASS)
        .output()
        .unwrap();
    let said = String::from_utf8_lossy(&out.stdout);
    assert!(
        out.status.success() && said.contains("1 passed"),
        "{said}\n{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

/// Shown as ignored elsewhere, with the reason, instead of missing from the list.
#[cfg(not(windows))]
#[test]
#[ignore = "n/a: only Windows has priority classes a program may raise again by itself"]
fn a_program_started_below_normal_raises_itself_with_its_first_request() {}
