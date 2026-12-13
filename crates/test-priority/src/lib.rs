//! The CPU priority class of a test process under Windows: raised back to normal when the run was started lower.
//!
//! A heavy command of a session runs with `BelowNormal` (the maintainer's low-priority starter), and every process
//! below it inherits that class: the test binary and each Neovim of the real engine it starts. Under Windows a
//! `BelowNormal` process gets no CPU at all while processes of normal priority fill every core: a call of the engine
//! that takes 0.2 s took up to 78 s (24 busy editors on 12 cores, 2026-11-29), and 9 of the 12 tests of
//! `tests/it/engine.rs` failed, at normal priority none. No time limit holds against that, so the tests that start the
//! real engine raise their process first, as testing.nvim does for a run of chosen files.
//!
//! Why this crate may hold unsafe code while the workspace forbids it: the priority class of a process is read and
//! set through the Windows API only (`GetPriorityClass`, `SetPriorityClass`), and no crate of the lock wraps them
//! safely. The one unsafe block is below; the crate is a dev-dependency of testing-hub and never part of the program
//! that is shipped.

use std::io;

/// The priority classes this crate tells apart; the ones above normal are one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Class {
    Idle,
    BelowNormal,
    Normal,
    Higher,
}

/// Raises this process to `Normal` when its class is lower (`Idle`, `BelowNormal`); a higher one is kept. Returns the
/// class it found. Other systems than Windows are left alone (`Ok(None)`): raising a nice value back needs a privilege.
///
/// # Errors
///
/// The error of the system when the class cannot be read or set.
pub fn raise_to_normal() -> io::Result<Option<Class>> {
    #[cfg(windows)]
    {
        let found = current()?;
        if matches!(found, Class::Idle | Class::BelowNormal) {
            set(Class::Normal)?;
        }
        Ok(Some(found))
    }
    #[cfg(not(windows))]
    {
        Ok(None)
    }
}

/// The class of this process.
///
/// # Errors
///
/// The error of the system when it cannot be read.
#[cfg(windows)]
pub fn current() -> io::Result<Class> {
    use windows_sys::Win32::System::Threading::{
        BELOW_NORMAL_PRIORITY_CLASS, IDLE_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS,
    };
    Ok(match priority_class(None)? {
        IDLE_PRIORITY_CLASS => Class::Idle,
        BELOW_NORMAL_PRIORITY_CLASS => Class::BelowNormal,
        NORMAL_PRIORITY_CLASS => Class::Normal,
        _ => Class::Higher,
    })
}

/// Sets the class of this process (`Higher` is `AboveNormal`); a test starts itself lower with it.
///
/// # Errors
///
/// The error of the system when it cannot be set.
#[cfg(windows)]
pub fn set(class: Class) -> io::Result<()> {
    use windows_sys::Win32::System::Threading::{
        ABOVE_NORMAL_PRIORITY_CLASS, BELOW_NORMAL_PRIORITY_CLASS, IDLE_PRIORITY_CLASS,
        NORMAL_PRIORITY_CLASS,
    };
    let flag = match class {
        Class::Idle => IDLE_PRIORITY_CLASS,
        Class::BelowNormal => BELOW_NORMAL_PRIORITY_CLASS,
        Class::Normal => NORMAL_PRIORITY_CLASS,
        Class::Higher => ABOVE_NORMAL_PRIORITY_CLASS,
    };
    priority_class(Some(flag)).map(|_| ())
}

/// Sets the class of this process when `set` names one, then reads it.
#[cfg(windows)]
#[allow(unsafe_code)]
fn priority_class(set: Option<u32>) -> io::Result<u32> {
    use windows_sys::Win32::System::Threading::{
        GetCurrentProcess, GetPriorityClass, SetPriorityClass,
    };
    // SAFETY: GetCurrentProcess returns a pseudo handle of this process that needs no closing and stays valid for
    // its lifetime; GetPriorityClass and SetPriorityClass take that handle and plain integers, write through no
    // pointer of ours and report failure by their return value (0), after which GetLastError is read at once.
    let (written, read) = unsafe {
        let me = GetCurrentProcess();
        let written = set.map(|flag| SetPriorityClass(me, flag));
        (written, GetPriorityClass(me))
    };
    if written == Some(0) || read == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(read)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    /// Lowered, then raised: the class follows, and a higher one is kept. One test: the class is the whole process's.
    #[test]
    fn a_process_started_lower_is_raised_to_normal_and_a_higher_one_is_kept() {
        let before = current().unwrap();
        set(Class::BelowNormal).unwrap();
        assert_eq!(current().unwrap(), Class::BelowNormal);
        assert_eq!(raise_to_normal().unwrap(), Some(Class::BelowNormal));
        assert_eq!(current().unwrap(), Class::Normal);

        set(Class::Idle).unwrap();
        assert_eq!(raise_to_normal().unwrap(), Some(Class::Idle));
        assert_eq!(current().unwrap(), Class::Normal);

        set(Class::Higher).unwrap();
        assert_eq!(raise_to_normal().unwrap(), Some(Class::Higher));
        assert_eq!(current().unwrap(), Class::Higher);

        set(before).unwrap();
    }
}
