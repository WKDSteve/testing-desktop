//! The update of testing mobil from inside the app: look at the development release on GitHub, load the package, check
//! it, and hand it to the installer of Android. The decisions and the loading are appkit's (`appkit_mobile::update`,
//! `release`), the Android side is its plugin; here is the order of the steps and what the page may know of them.
//!
//! - Nothing is loaded and nothing is installed without a tap of the person, and Android asks once more.
//! - Looking by itself is off until the person switches it on. Then it looks when the app opens, at most once a day.
//! - The page names no address, no file and no version: it only says which step is next.
//! - The permission to install is asked for before the package is loaded: some versions of Android end the app when it
//!   is given, and what was loaded would be gone.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use appkit_mobile::release::{Source, Web};
use appkit_mobile::update::{Offer, Package, Verdict};
use serde::{Deserialize, Serialize};

/// Where the development package is published (`scripts/android-sign-and-upload.ps1`).
pub const SOURCE: Source = Source {
    repository: "WKDSteve/testing-desktop",
    tag: "android-dev",
    schema: "testing-android-dev/1",
    record: "android.json",
    sums: "SHA256SUMS-android",
};

/// How long the app does not look again by itself.
const PAUSE: u64 = 24 * 60 * 60;

/// Every reason the page may get; it has words for each (`ui/src/mobile/update.test.ts` reads this list).
const WORDS: [&str; 22] = [
    "blocked",
    "busy",
    "cancelled",
    "checksum",
    "cut_off",
    "elsewhere",
    "failed",
    "malformed",
    "missing",
    "no_version",
    "not_allowed",
    "not_newer",
    "not_there",
    "offline",
    "other_app",
    "other_key",
    "other_version",
    "server",
    "size",
    "storage",
    "unfit",
    "unsupported",
];

/// A reason as one of [`WORDS`].
pub fn word(text: &str) -> &'static str {
    WORDS
        .iter()
        .find(|w| **w == text)
        .copied()
        .unwrap_or("failed")
}

/// What the platform does for an update. Every call blocks until the platform (or the person) answers.
pub trait Phone: Send + Sync {
    fn installed(&self) -> Result<Package, &'static str>;
    fn package_at(&self, path: &std::path::Path) -> Result<Package, &'static str>;
    fn may_install(&self) -> Result<bool, &'static str>;
    /// Opens the page of the system for the permission; the answer is what the person chose there.
    fn ask_to_install(&self) -> Result<bool, &'static str>;
    fn install(&self, path: &std::path::Path) -> Result<(), &'static str>;
}

/// What is kept over a restart.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Kept {
    /// Look by itself. Off until the person switches it on.
    #[serde(default)]
    auto: bool,
    /// The one notice that the app can look by itself was shown.
    #[serde(default)]
    told: bool,
    /// When the app last looked by itself, in seconds.
    #[serde(default)]
    looked_at: u64,
}

/// A newer package, for the page to show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Found {
    version: Option<String>,
    build: Option<u32>,
    bytes: u64,
}

/// Where the update stands, for the page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UpdateState {
    /// This is an installed app that can update itself; not the preview on a desktop.
    supported: bool,
    version: String,
    build: Option<u32>,
    auto: bool,
    told: bool,
    found: Option<Found>,
    /// The package is being loaded; `seen` of its bytes are there.
    loading: bool,
    seen: u64,
    /// The package is there and is the announced one.
    loaded: bool,
}

pub struct Updater {
    phone: Arc<dyn Phone>,
    web: Arc<dyn Web>,
    version: String,
    /// The folder of the package, in the cache of the app: only the app can write there.
    dir: PathBuf,
    file: PathBuf,
    kept: Mutex<Kept>,
    installed: Mutex<Option<Package>>,
    offer: Mutex<Option<Offer>>,
    loading: AtomicBool,
    loaded: AtomicBool,
    seen: AtomicU64,
    /// One step at a time: a second tap says `busy`.
    step: Arc<tokio::sync::Mutex<()>>,
    stop: Mutex<Option<tokio::task::AbortHandle>>,
}

fn lock<T>(slot: &Mutex<T>) -> MutexGuard<'_, T> {
    slot.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Says that the package is being loaded, until it is dropped: also when the load is stopped.
struct Loading(Arc<Updater>);

impl Loading {
    fn begin(updater: Arc<Updater>) -> Self {
        updater.seen.store(0, Ordering::Relaxed);
        updater.loading.store(true, Ordering::Relaxed);
        Self(updater)
    }
}

impl Drop for Loading {
    fn drop(&mut self) {
        self.0.loading.store(false, Ordering::Relaxed);
    }
}

impl Updater {
    /// `dir` is a folder of its own below the cache of the app, `file` keeps the choice of the person.
    pub fn open(
        phone: Arc<dyn Phone>,
        web: Arc<dyn Web>,
        version: String,
        dir: PathBuf,
        file: PathBuf,
    ) -> Arc<Self> {
        // The package of an update that was installed, or of one nobody installed.
        let _ = std::fs::remove_dir_all(&dir);
        let kept = std::fs::read(&file)
            .ok()
            .and_then(|text| serde_json::from_slice(&text).ok())
            .unwrap_or_default();
        Arc::new(Self {
            phone,
            web,
            version,
            dir,
            file,
            kept: Mutex::new(kept),
            installed: Mutex::new(None),
            offer: Mutex::new(None),
            loading: AtomicBool::new(false),
            loaded: AtomicBool::new(false),
            seen: AtomicU64::new(0),
            step: Arc::default(),
            stop: Mutex::new(None),
        })
    }

    fn package(&self) -> PathBuf {
        self.dir.join("update.apk")
    }

    /// Ask the platform, off the async runtime.
    async fn ask<T: Send + 'static>(
        &self,
        question: impl FnOnce(&dyn Phone) -> Result<T, &'static str> + Send + 'static,
    ) -> Result<T, &'static str> {
        let phone = Arc::clone(&self.phone);
        tauri::async_runtime::spawn_blocking(move || question(phone.as_ref()))
            .await
            .unwrap_or(Err("failed"))
    }

    /// The installed app; it cannot change while it runs, so the platform is asked once.
    async fn installed(&self) -> Result<Package, &'static str> {
        if let Some(known) = lock(&self.installed).clone() {
            return Ok(known);
        }
        let read = self.ask(|phone| phone.installed()).await?;
        *lock(&self.installed) = Some(read.clone());
        Ok(read)
    }

    fn keep(&self, change: impl FnOnce(&mut Kept)) -> Result<(), &'static str> {
        let mut kept = lock(&self.kept);
        let mut next = kept.clone();
        change(&mut next);
        let text = serde_json::to_vec(&next).map_err(|_| "failed")?;
        let part = self.file.with_extension("part");
        std::fs::write(&part, text).map_err(|_| "storage")?;
        std::fs::rename(&part, &self.file).map_err(|_| "storage")?;
        *kept = next;
        Ok(())
    }

    pub async fn state(&self) -> UpdateState {
        let installed = self.installed().await.ok();
        let kept = lock(&self.kept).clone();
        let found = lock(&self.offer).as_ref().map(|offer| Found {
            version: offer.version_name.clone(),
            build: offer.version_code,
            bytes: offer.bytes,
        });
        UpdateState {
            supported: installed.is_some(),
            version: self.version.clone(),
            build: installed.map(|p| p.version_code),
            auto: kept.auto,
            told: kept.told,
            found,
            loading: self.loading.load(Ordering::Relaxed),
            seen: self.seen.load(Ordering::Relaxed),
            loaded: self.loaded.load(Ordering::Relaxed),
        }
    }

    pub fn set_auto(&self, on: bool) -> Result<(), &'static str> {
        self.keep(|kept| {
            kept.auto = on;
            kept.told = true;
        })
    }

    pub fn told(&self) -> Result<(), &'static str> {
        self.keep(|kept| kept.told = true)
    }

    /// The app was opened: look by itself, when the person wants that and the last time is a day ago. Whatever goes
    /// wrong is not worth a word, since nobody asked; it looks again the next time.
    pub async fn opened(&self, now: u64) {
        let due = {
            let kept = lock(&self.kept);
            // A clock that was set back does not switch it off.
            kept.auto && (kept.looked_at > now || now - kept.looked_at >= PAUSE)
        };
        if due && self.look().await.is_ok() {
            let _ = self.keep(|kept| kept.looked_at = now);
        }
    }

    /// Is there a newer package? [`Updater::state`] has it then.
    pub async fn look(&self) -> Result<(), &'static str> {
        let _step = self.step.try_lock().map_err(|_| "busy")?;
        let installed = self.installed().await?;
        let offer = SOURCE
            .look(self.web.as_ref())
            .await
            .map_err(|e| word(e.word()))?;
        let newer = match offer.against(&installed, None) {
            Ok(Verdict::Newer) => Some(offer),
            Ok(Verdict::Current) => None,
            Err(why) => {
                self.replace(None);
                return Err(word(why.word()));
            }
        };
        self.replace(newer);
        Ok(())
    }

    /// Another offer: a package that was loaded for the last one is not it.
    fn replace(&self, next: Option<Offer>) {
        let mut offer = lock(&self.offer);
        if *offer != next {
            self.throw_away();
            *offer = next;
        }
    }

    fn throw_away(&self) {
        self.loaded.store(false, Ordering::Relaxed);
        let _ = std::fs::remove_file(self.package());
    }

    /// Load the package and check that it is the announced one, signed as the installed app. [`Updater::stop`] ends it.
    pub async fn load(self: &Arc<Self>) -> Result<(), &'static str> {
        let step = Arc::clone(&self.step)
            .try_lock_owned()
            .map_err(|_| "busy")?;
        if !self.ask(|phone| phone.may_install()).await? {
            return Err("not_allowed");
        }
        let me = Arc::clone(self);
        // A task of its own, so that it can be stopped; the lock and the flag end with it.
        let task = tauri::async_runtime::spawn(async move {
            let _step = step;
            let _loading = Loading::begin(Arc::clone(&me));
            me.load_now().await
        });
        *lock(&self.stop) = Some(task.inner().abort_handle());
        let done = task.await;
        *lock(&self.stop) = None;
        // Stopped: the half file went with the task.
        done.unwrap_or(Err("cancelled"))
    }

    async fn load_now(&self) -> Result<(), &'static str> {
        let offer = lock(&self.offer).clone().ok_or("not_there")?;
        let installed = self.installed().await?;
        self.throw_away();
        std::fs::create_dir_all(&self.dir).map_err(|_| "storage")?;
        SOURCE
            .load(
                self.web.as_ref(),
                &offer,
                &self.package(),
                &mut |seen, _| self.seen.store(seen, Ordering::Relaxed),
            )
            .await
            .map_err(|e| word(e.word()))?;
        self.checked(&offer, &installed).await?;
        self.loaded.store(true, Ordering::Relaxed);
        Ok(())
    }

    /// Is the file the update of this app? One that is not is removed.
    async fn checked(&self, offer: &Offer, installed: &Package) -> Result<(), &'static str> {
        let path = self.package();
        let checked = self
            .ask(move |phone| phone.package_at(&path))
            .await
            .and_then(|file| {
                offer
                    .accepts(installed, &file)
                    .map_err(|why| word(why.word()))
            });
        if checked.is_err() {
            self.throw_away();
        }
        checked
    }

    pub fn stop(&self) {
        if let Some(task) = lock(&self.stop).as_ref() {
            task.abort();
        }
    }

    /// The person tapped "install": the file is checked once more and goes to the installer, which asks as well. When
    /// it is installed, Android ends the app, so an answer mostly means that nothing was installed.
    pub async fn install(&self) -> Result<(), &'static str> {
        let _step = self.step.try_lock().map_err(|_| "busy")?;
        if !self.loaded.load(Ordering::Relaxed) {
            return Err("not_there");
        }
        let offer = lock(&self.offer).clone().ok_or("not_there")?;
        let installed = self.installed().await?;
        if !self.ask(|phone| phone.may_install()).await? {
            return Err("not_allowed");
        }
        self.checked(&offer, &installed).await?;
        let path = self.package();
        self.ask(move |phone| phone.install(&path)).await
    }

    /// Open the page of the system where the person lets this app install packages.
    pub async fn allow(&self) -> Result<(), &'static str> {
        if self.ask(|phone| phone.ask_to_install()).await? {
            Ok(())
        } else {
            Err("not_allowed")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use appkit_mobile::link::BoxFuture;
    use appkit_mobile::release::{Answer, Failed, Patience, Sink};
    use std::path::Path;
    use std::time::Duration;
    use tauri::async_runtime::block_on;

    /// A step that does not come to its end fails the test instead of holding it.
    fn soon<T>(step: impl Future<Output = T>) -> T {
        block_on(async { tokio::time::timeout(Duration::from_secs(5), step).await })
            .expect("it ends within 5 s")
    }

    const KEY: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const OTHER_KEY: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const APK: &str = "testing-mobile-dev-1234567.apk";
    /// The bytes of the package `apk` and their checksum.
    const BYTES: &[u8] = b"hello";
    const SUM: &str = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";

    fn package(code: u32, key: &str) -> Package {
        Package {
            id: "io.github.wkdsteve.testing".to_owned(),
            version_code: code,
            certificates: vec![key.to_owned()],
        }
    }

    struct FakePhone {
        allowed: AtomicBool,
        file: Mutex<Package>,
        asked: Mutex<Vec<&'static str>>,
    }

    impl Phone for FakePhone {
        fn installed(&self) -> Result<Package, &'static str> {
            Ok(package(100, KEY))
        }
        fn package_at(&self, path: &Path) -> Result<Package, &'static str> {
            assert!(path.is_file());
            Ok(lock(&self.file).clone())
        }
        fn may_install(&self) -> Result<bool, &'static str> {
            Ok(self.allowed.load(Ordering::Relaxed))
        }
        fn ask_to_install(&self) -> Result<bool, &'static str> {
            lock(&self.asked).push("ask");
            Ok(self.allowed.load(Ordering::Relaxed))
        }
        fn install(&self, path: &Path) -> Result<(), &'static str> {
            assert_eq!(std::fs::read(path).unwrap(), BYTES);
            lock(&self.asked).push("install");
            Err("cancelled")
        }
    }

    /// A release with a package of version code `code`; counts what is fetched.
    struct FakeWeb {
        code: AtomicU64,
        offline: AtomicBool,
        /// The package never comes to its end.
        hangs: AtomicBool,
        fetched: Mutex<Vec<String>>,
    }

    impl FakeWeb {
        fn record(&self) -> String {
            let code = self.code.load(Ordering::Relaxed);
            serde_json::json!({
                "schema": SOURCE.schema,
                "commit": "0123456789012345678901234567890123456789",
                "apk": APK,
                "apk_sha256": SUM,
                "apk_bytes": BYTES.len(),
                "certificate_sha256": KEY,
                "version_code": code,
                "version_name": "0.1.0",
            })
            .to_string()
        }

        fn sums(&self) -> String {
            format!(
                "{SUM}  {APK}\n{}  android.json\n",
                sha256(self.record().as_bytes())
            )
        }
    }

    /// SHA-256 for the fake release.
    fn sha256(data: &[u8]) -> String {
        use sha2::{Digest, Sha256};
        Sha256::digest(data)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect()
    }

    impl Web for FakeWeb {
        fn get<'a>(
            &'a self,
            url: &'a str,
            _: Patience,
            sink: &'a mut Sink<'a>,
        ) -> BoxFuture<'a, Result<Answer, Failed>> {
            Box::pin(async move {
                let name = url.rsplit('/').next().unwrap().to_owned();
                lock(&self.fetched).push(name.clone());
                if self.offline.load(Ordering::Relaxed) {
                    return Err(Failed::Offline);
                }
                match name.as_str() {
                    "android.json" => sink(self.record().as_bytes())?,
                    "SHA256SUMS-android" => sink(self.sums().as_bytes())?,
                    APK => {
                        sink(&BYTES[..2])?;
                        if self.hangs.load(Ordering::Relaxed) {
                            std::future::pending::<()>().await;
                        }
                        sink(&BYTES[2..])?;
                    }
                    _ => return Ok(Answer::Status(404)),
                }
                Ok(Answer::Whole)
            })
        }
    }

    struct Bench {
        updater: Arc<Updater>,
        phone: Arc<FakePhone>,
        web: Arc<FakeWeb>,
        root: PathBuf,
    }

    impl Drop for Bench {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    impl Bench {
        fn new(name: &str) -> Self {
            let root = std::env::temp_dir().join(format!(
                "testing-mobile-update-{}-{name}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(&root).unwrap();
            let phone = Arc::new(FakePhone {
                allowed: AtomicBool::new(true),
                file: Mutex::new(package(200, KEY)),
                asked: Mutex::default(),
            });
            let web = Arc::new(FakeWeb {
                code: AtomicU64::new(200),
                offline: AtomicBool::new(false),
                hangs: AtomicBool::new(false),
                fetched: Mutex::default(),
            });
            let updater = Self::updater(&phone, &web, &root);
            Self {
                updater,
                phone,
                web,
                root,
            }
        }

        fn updater(phone: &Arc<FakePhone>, web: &Arc<FakeWeb>, root: &Path) -> Arc<Updater> {
            Updater::open(
                Arc::clone(phone) as Arc<dyn Phone>,
                Arc::clone(web) as Arc<dyn Web>,
                "0.1.0".to_owned(),
                root.join("update"),
                root.join("update.json"),
            )
        }

        /// The app is closed and opened again.
        fn restart(&mut self) {
            self.updater = Self::updater(&self.phone, &self.web, &self.root);
        }

        fn state(&self) -> UpdateState {
            block_on(self.updater.state())
        }

        fn apk(&self) -> PathBuf {
            self.root.join("update").join("update.apk")
        }

        fn fetches(&self) -> usize {
            lock(&self.web.fetched).len()
        }
    }

    #[test]
    fn looking_shows_a_newer_package_and_loads_nothing() {
        let b = Bench::new("look");
        assert_eq!(b.state().found, None);
        block_on(b.updater.look()).unwrap();
        let state = b.state();
        assert_eq!(
            state.found,
            Some(Found {
                version: Some("0.1.0".to_owned()),
                build: Some(200),
                bytes: 5
            })
        );
        assert_eq!((state.build, state.loaded), (Some(100), false));
        assert_eq!(
            *lock(&b.web.fetched),
            ["android.json", "SHA256SUMS-android"]
        );
    }

    #[test]
    fn the_same_or_an_older_package_is_no_update() {
        let b = Bench::new("current");
        for code in [100, 99] {
            b.web.code.store(code, Ordering::Relaxed);
            block_on(b.updater.look()).unwrap();
            assert_eq!(b.state().found, None, "{code}");
        }
        assert_eq!(block_on(b.updater.load()), Err("not_there"));
    }

    #[test]
    fn a_package_is_loaded_checked_and_installed_only_by_its_own_calls() {
        let b = Bench::new("install");
        block_on(b.updater.look()).unwrap();
        assert_eq!(block_on(b.updater.install()), Err("not_there"));
        block_on(b.updater.load()).unwrap();
        let state = b.state();
        assert!(state.loaded && !state.loading);
        assert_eq!(state.seen, 5);
        assert!(lock(&b.phone.asked).is_empty(), "loading installs nothing");
        // The person said no to Android: the package stays for another try.
        assert_eq!(block_on(b.updater.install()), Err("cancelled"));
        assert_eq!(*lock(&b.phone.asked), ["install"]);
        assert!(b.state().loaded && b.apk().is_file());
    }

    #[test]
    fn a_package_that_is_not_this_app_is_removed_and_never_installed() {
        let b = Bench::new("other-key");
        *lock(&b.phone.file) = package(200, OTHER_KEY);
        block_on(b.updater.look()).unwrap();
        assert_eq!(block_on(b.updater.load()), Err("other_key"));
        assert!(!b.apk().exists() && !b.state().loaded);
        assert_eq!(block_on(b.updater.install()), Err("not_there"));

        // Changed after it was loaded: the check before the installer finds it.
        *lock(&b.phone.file) = package(200, KEY);
        block_on(b.updater.load()).unwrap();
        *lock(&b.phone.file) = package(201, KEY);
        assert_eq!(block_on(b.updater.install()), Err("other_version"));
        assert!(!b.apk().exists() && !b.state().loaded);
        assert!(lock(&b.phone.asked).is_empty());
    }

    #[test]
    fn the_permission_is_asked_for_before_anything_is_loaded() {
        let b = Bench::new("permission");
        block_on(b.updater.look()).unwrap();
        b.phone.allowed.store(false, Ordering::Relaxed);
        let before = b.fetches();
        assert_eq!(block_on(b.updater.load()), Err("not_allowed"));
        assert_eq!(b.fetches(), before);
        assert_eq!(block_on(b.updater.allow()), Err("not_allowed"));
        b.phone.allowed.store(true, Ordering::Relaxed);
        block_on(b.updater.allow()).unwrap();
        block_on(b.updater.load()).unwrap();
        // Taken back in between.
        b.phone.allowed.store(false, Ordering::Relaxed);
        assert_eq!(block_on(b.updater.install()), Err("not_allowed"));
        assert_eq!(*lock(&b.phone.asked), ["ask", "ask"]);
    }

    #[test]
    fn a_load_can_be_stopped_and_leaves_nothing() {
        let b = Bench::new("stop");
        block_on(b.updater.look()).unwrap();
        b.web.hangs.store(true, Ordering::Relaxed);
        let updater = Arc::clone(&b.updater);
        let load = tauri::async_runtime::spawn(async move { updater.load().await });
        for _ in 0..1000 {
            if b.state().seen == 2 {
                break;
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(b.state().seen, 2);
        assert!(b.state().loading);
        assert_eq!(soon(b.updater.load()), Err("busy"));
        assert_eq!(block_on(b.updater.look()), Err("busy"));
        b.updater.stop();
        assert_eq!(soon(load).unwrap(), Err("cancelled"));
        assert!(!b.state().loading && !b.state().loaded);
        assert_eq!(
            std::fs::read_dir(b.root.join("update")).unwrap().count(),
            0,
            "no half file"
        );
        b.web.hangs.store(false, Ordering::Relaxed);
        block_on(b.updater.load()).unwrap();
    }

    #[test]
    fn a_newer_offer_drops_the_package_of_the_last_one() {
        let b = Bench::new("replaced");
        block_on(b.updater.look()).unwrap();
        block_on(b.updater.load()).unwrap();
        block_on(b.updater.look()).unwrap();
        assert!(b.state().loaded, "the same offer keeps it");
        b.web.code.store(300, Ordering::Relaxed);
        block_on(b.updater.look()).unwrap();
        assert!(!b.state().loaded && !b.apk().exists());
    }

    #[test]
    fn looking_by_itself_is_off_until_it_is_switched_on_and_then_once_a_day() {
        let mut b = Bench::new("auto");
        let now = 1_800_000_000;
        assert!(!b.state().auto && !b.state().told);
        block_on(b.updater.opened(now));
        assert_eq!(b.fetches(), 0, "off");

        b.updater.set_auto(true).unwrap();
        // Offline: no word, and it does not count as looked.
        b.web.offline.store(true, Ordering::Relaxed);
        block_on(b.updater.opened(now));
        b.web.offline.store(false, Ordering::Relaxed);
        assert_eq!((b.fetches(), b.state().found), (1, None));

        block_on(b.updater.opened(now));
        assert_eq!(b.fetches(), 3);
        assert!(
            b.state().found.is_some() && !b.state().loaded,
            "only looked"
        );

        b.restart();
        assert!(b.state().auto && b.state().told, "kept over a restart");
        block_on(b.updater.opened(now + PAUSE - 1));
        assert_eq!(b.fetches(), 3, "not again on the same day");
        block_on(b.updater.opened(now + PAUSE));
        assert_eq!(b.fetches(), 5);
        block_on(b.updater.opened(now));
        assert_eq!(b.fetches(), 7, "a clock set back");

        b.updater.set_auto(false).unwrap();
        block_on(b.updater.opened(now + 9 * PAUSE));
        assert_eq!(b.fetches(), 7);
    }

    #[test]
    fn the_notice_is_shown_once_and_switches_nothing_on() {
        let mut b = Bench::new("told");
        b.updater.told().unwrap();
        b.restart();
        assert!(b.state().told && !b.state().auto);
    }

    #[test]
    fn a_broken_file_of_the_choice_is_the_default() {
        let mut b = Bench::new("broken");
        std::fs::write(b.root.join("update.json"), b"{\"auto\":").unwrap();
        b.restart();
        assert!(!b.state().auto && !b.state().told);
    }

    #[test]
    fn a_restart_removes_a_package_that_was_left() {
        let mut b = Bench::new("left");
        block_on(b.updater.look()).unwrap();
        block_on(b.updater.load()).unwrap();
        assert!(b.apk().is_file());
        b.restart();
        assert!(!b.apk().exists());
    }

    #[test]
    fn a_reason_is_a_word_of_the_page() {
        assert_eq!(word("other_key"), "other_key");
        assert_eq!(word("something new"), "failed");
        assert!(WORDS.is_sorted());
    }
}
