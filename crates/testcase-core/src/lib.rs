//! The test cases of the editor as files (`testing-case/1` of testing.nvim, `schemas/testing-case/1` there): a case
//! (`<id>.case.json`) is a test sheet as data, a module (`<id>.module.json`) names the targets of one engine, a list
//! (`<id>.list.json`) names cases to run.
//!
//! - [`canonical`]: the one form the files are written in, byte for byte the form of `testing.case` in testing.nvim,
//!   so the editor writes a file back unchanged and a diff shows the one step that changed.
//! - [`catalog`]: the steps and their fields, read from `testing call steps` (`testing-sheet-steps/1`), which give the
//!   order of the fields of a step.
//! - [`check`]: a file read and checked as testing.nvim does, each problem with its file, step and field; the
//!   steps against the catalog of the case's engine, the targets of modules looked up next to it.
//! - [`edit`]: the catalog of one engine for the dropdowns of the editor, and a rename with the files that name it.
//! - [`import`]: a `*.sheet.lua` whose steps are literals, read with `sheet-read`, as a case.
//! - [`web`]: the core as the web variant calls it, JSON in and out (the WebAssembly build, `crates/testcase-wasm`).

pub mod canonical;
pub mod catalog;
pub mod check;
pub mod edit;
pub mod import;
pub mod web;

pub use catalog::Catalog;
pub use check::{Kind, Loaded, Problem};

/// The schema of the files.
pub const SCHEMA: &str = "testing-case/1";
