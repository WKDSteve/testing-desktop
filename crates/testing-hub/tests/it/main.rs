//! The integration tests of testing-hub as one test program: every file directly in `tests/` would be a program of
//! its own that links the whole library again, and cargo runs the programs one after the other. Run one module with
//! `cargo test -p testing-hub --test it <module>::`.
//!
//! The tests of `engine` still run one at a time among themselves (`STEPPING` there); across the modules at most as
//! many tests run at once as the test threads allow (the cores of the machine, as in each program before).
//! `window_program.rs` stays a program of its own: it is run in the profile release-test.

#[path = "../common/mod.rs"]
mod common;

mod autostart;
mod background;
mod cases;
mod cli;
mod engine;
mod golden_copy;
mod launch;
mod patience;
mod phone;
mod program_icon;
mod release;
mod routes;
mod security;
mod sheetstep;
mod temp_hygiene;
