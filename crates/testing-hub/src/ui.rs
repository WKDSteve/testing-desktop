//! The files of the user interface, held in memory (`appkit_hub::pages`): the built UI (`ui/dist`) that `build.rs` puts
//! into the program, or for development the folder
//! `TESTING_HUB_UI_DIR` names, read once at start.

pub use appkit_hub::pages::{UiFile, UiFiles};

/// The interface that is part of this program (empty when it was built without `ui/dist`).
#[must_use]
pub fn embedded() -> UiFiles {
    appkit_hub::embedded_pages!()
}
