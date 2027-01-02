//! The token of GitHub the page loads an export with. It rests sealed in the private folder of the app, by a key of the
//! Android Keystore (`appkit_mobile::secret`); the page gets it for its requests to `api.github.com` and keeps it
//! nowhere. There is one, under one name: the page names no secret and no file. Nothing here is logged, and a failure
//! is one word.

use std::path::Path;
use std::sync::Arc;

use appkit_mobile::secret::{Sealer, SecretFile};

/// The longest token that is taken; GitHub's are below 256 characters.
const MAX_TOKEN: usize = 1024;

pub struct Tokens {
    file: SecretFile,
    sealer: Arc<dyn Sealer>,
}

impl Tokens {
    pub fn new(dir: &Path, sealer: Arc<dyn Sealer>) -> Self {
        Self {
            file: SecretFile::new(dir.join("github.sealed"), "github"),
            sealer,
        }
    }

    /// Keep the token. Only what can stand in a header is one.
    pub fn save(&self, token: &str) -> Result<(), &'static str> {
        if !(1..=MAX_TOKEN).contains(&token.len()) || !token.bytes().all(|b| b.is_ascii_graphic()) {
            return Err("bad_token");
        }
        self.file.save(&*self.sealer, token).map_err(|_| "failed")
    }

    /// The kept token; `None` when there is none, or when it does not open any more.
    pub fn load(&self) -> Result<Option<String>, &'static str> {
        self.file.load(&*self.sealer).map_err(|_| "failed")
    }

    pub fn forget(&self) -> Result<(), &'static str> {
        self.file.forget(&*self.sealer).map_err(|_| "failed")
    }
}

#[cfg(target_os = "android")]
pub struct Keystore<R: tauri::Runtime>(pub tauri::AppHandle<R>);

#[cfg(target_os = "android")]
impl<R: tauri::Runtime> Sealer for Keystore<R> {
    fn seal(&self, name: &str, plain: &[u8]) -> Result<Vec<u8>, appkit_mobile::secret::SealError> {
        platform(&self.0).seal_secret(name, plain).map_err(word)
    }
    fn open(&self, name: &str, sealed: &[u8]) -> Result<Vec<u8>, appkit_mobile::secret::SealError> {
        platform(&self.0).open_secret(name, sealed).map_err(word)
    }
    fn forget(&self, name: &str) -> Result<(), appkit_mobile::secret::SealError> {
        platform(&self.0).forget_secret(name).map_err(word)
    }
}

#[cfg(target_os = "android")]
fn platform<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> tauri::State<'_, tauri_plugin_appkit::Platform<R>> {
    use tauri::Manager as _;
    app.state::<tauri_plugin_appkit::Platform<R>>()
}

#[cfg(target_os = "android")]
#[allow(clippy::needless_pass_by_value)] // the shape `map_err` wants
fn word(why: tauri_plugin_appkit::Refused) -> appkit_mobile::secret::SealError {
    if why.0 == "gone" {
        appkit_mobile::secret::SealError::Gone
    } else {
        appkit_mobile::secret::SealError::Failed
    }
}

#[cfg(all(test, not(target_os = "android")))]
mod tests {
    use super::*;
    use appkit_mobile::secret::SoftwareSealer;

    const TOKEN: &str = "github_pat_madeUp0123456789";

    /// A folder of this test alone, gone with it.
    struct Folder(std::path::PathBuf);
    impl Folder {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "testing-mobile-token-{name}-{}",
                std::process::id()
            ));
            std::fs::create_dir_all(&dir).expect("a folder for the test");
            Self(dir)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_token_is_kept_sealed_given_back_and_forgotten() {
        let dir = Folder::new("kept");
        let tokens = Tokens::new(&dir.0, Arc::new(SoftwareSealer::default()));
        assert_eq!(tokens.load(), Ok(None));
        tokens.save(TOKEN).expect("kept");
        assert_eq!(tokens.load(), Ok(Some(TOKEN.to_owned())));
        for entry in std::fs::read_dir(&dir.0).expect("the folder") {
            let bytes = std::fs::read(entry.expect("an entry").path()).expect("a file");
            assert!(!bytes.windows(TOKEN.len()).any(|w| w == TOKEN.as_bytes()));
        }
        tokens.forget().expect("forgotten");
        assert_eq!(tokens.load(), Ok(None));
        assert_eq!(std::fs::read_dir(&dir.0).expect("the folder").count(), 0);
    }

    #[test]
    fn what_cannot_stand_in_a_header_is_no_token_and_the_one_before_stays() {
        let dir = Folder::new("refused");
        let tokens = Tokens::new(&dir.0, Arc::new(SoftwareSealer::default()));
        tokens.save(TOKEN).expect("kept");
        for bad in ["", "a b", "a\nb", "tök", &"x".repeat(MAX_TOKEN + 1)] {
            assert_eq!(tokens.save(bad), Err("bad_token"), "{bad:?}");
        }
        assert_eq!(tokens.load(), Ok(Some(TOKEN.to_owned())));
    }
}
