//! The integration tests of testing-hub as one test program: every file directly in `tests/` would be a program of
//! its own that links the whole library again, and cargo runs the programs one after the other. Run one module with
//! `cargo test -p testing-hub --test it <module>::`.
//!
//! Across the modules at most as many tests run at once as the test threads allow (the cores of the machine, as in
//! each program before). Two stay programs of their own: `window_program.rs` is run in the profile release-test, and
//! `engine.rs` lowers the priority class of its process in a test (crates/test-priority), which belongs to the whole
//! program: in here it would lower every module's tests and the Neovims they start. This program only ever raises
//! itself to normal, once (`common::at_normal_priority`, held by `priority.rs`).

#[path = "../common/mod.rs"]
mod common;

mod autostart;
mod background;
mod cases;
mod cli;
mod golden_copy;
mod launch;
mod layout;
mod machines;
mod patience;
mod phone;
mod priority;
mod program_icon;
mod release;
mod routes;
mod security;
mod sheetstep;
mod temp_hygiene;
mod usage;
