//! Sending the request about a step of a sheet to an AI, through the headless entry of ai.nvim
//! (`scripts/headless.lua` of an ai.nvim checkout, `docs/headless.md` there): a child per request, one JSON line on
//! its stdin, JSON lines on its stdout.
//!
//! The hub holds no key and decides nothing about where data may go:
//!
//! - Without the setting `explain_send` in `config.json` there is no program, and nothing is ever sent.
//! - The policy (which data class may reach which provider) is a file the person names in that setting. The hub
//!   reads it for every call and hands it to the child as `AI_HEADLESS_POLICY`; nothing of a request reaches it, and
//!   the hub's own environment never supplies it.
//! - The data class, the provider and the model are words of the setting, never of the page.
//! - The text that is sent is the request the engine built for this run last (`sheetstep`), never a text of the page.
//! - The child gets the allow-listed environment of any child of the hub, plus the variables the setting names
//!   (`pass_env`: where the key of a provider is, or its host). A name that would replace the policy is refused.
//! - One request at a time, with a time limit; a cancel or the end of the hub ends the child and what it started.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use appkit_core::child::{self, Environment, Leftovers, Run, Start};
use appkit_core::proc::ProcError;
use appkit_hub::discovery::Setup;
use appkit_hub::engine::child_env;
use appkit_hub::env::Env;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::oneshot;

/// The variable the child reads its policy from.
pub const POLICY_VAR: &str = "AI_HEADLESS_POLICY";

/// How long the provider may take for an answer; the entry of ai.nvim gets the same limit in the request.
pub const SEND_TIMEOUT: Duration = Duration::from_secs(120);

/// How long the question where a request would go may take (`dry_run`: nothing is sent).
pub const TARGET_TIMEOUT: Duration = Duration::from_secs(20);

/// What the hub adds to a limit of the request before it ends the child itself: the start of Neovim.
const START_SLACK: Duration = Duration::from_secs(15);

/// The largest policy file.
pub const MAX_POLICY_BYTES: u64 = 64 * 1024;

/// The most the child may write: an answer comes twice (in pieces and whole).
const MAX_STDOUT: usize = 4 * 1024 * 1024;
const MAX_STDERR: usize = 64 * 1024;

/// The longest message of the child that is shown.
const MAX_MESSAGE_CHARS: usize = 600;

/// The most names of `pass_env`.
pub const MAX_PASS_ENV: usize = 16;

/// The setting `explain_send` of `config.json`: how the request about a step is sent. A statement of the person about
/// this device; without it the page offers no sending.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ExplainSend {
    /// The checkout of ai.nvim whose `scripts/headless.lua` is started.
    pub ai_nvim_dir: PathBuf,
    /// The JSON file of the policy, as `docs/headless.md` of ai.nvim describes `AI_HEADLESS_POLICY`.
    pub policy_file: PathBuf,
    /// The data class of a request about a step, a name of the policy.
    pub data_class: String,
    /// The provider a request goes to; there is no fallback.
    pub provider: String,
    /// The model; none: the default of the provider.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    /// Variables of the hub's environment the child gets on top of the allow-list: where the key of the provider
    /// is, or its host.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pass_env: Vec<String>,
}

/// Is this a word a setting may hand to the entry (a class, a provider, a model)?
fn is_word(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 100
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | ':' | '/'))
}

/// Is this the name of a variable `pass_env` may name? Never the policy, never a switch of the entry itself.
fn is_pass_name(name: &str) -> bool {
    let mut chars = name.chars();
    let head = chars
        .next()
        .is_some_and(|c| c.is_ascii_alphabetic() || c == '_');
    head && name.len() <= 64
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
        && !name.to_ascii_uppercase().starts_with("AI_HEADLESS")
}

impl ExplainSend {
    /// # Errors
    ///
    /// The reason, naming the field, without a path.
    pub fn validate(&self) -> Result<(), String> {
        crate::settings::check_path("explain_send.ai_nvim_dir", &self.ai_nvim_dir)?;
        crate::settings::check_path("explain_send.policy_file", &self.policy_file)?;
        for (name, word) in [
            ("data_class", Some(&self.data_class)),
            ("provider", Some(&self.provider)),
            ("model", self.model.as_ref()),
        ] {
            if word.is_some_and(|w| !is_word(w)) {
                return Err(format!("explain_send.{name} must be one plain word"));
            }
        }
        if self.pass_env.len() > MAX_PASS_ENV {
            return Err(format!(
                "explain_send.pass_env names more than {MAX_PASS_ENV} variables"
            ));
        }
        if self.pass_env.iter().any(|name| !is_pass_name(name)) {
            return Err(
                "explain_send.pass_env holds a name that is no variable the hub passes on"
                    .to_owned(),
            );
        }
        Ok(())
    }
}

/// How the entry is started and what every request carries. The program is Neovim with the script of ai.nvim; a test
/// gives a script of its own.
#[derive(Debug, Clone)]
pub struct SendProgram {
    pub program: PathBuf,
    pub args: Vec<OsString>,
    /// The environment of the child, without the policy.
    pub env: Vec<(OsString, OsString)>,
    pub cwd: Option<PathBuf>,
    pub policy_file: PathBuf,
    pub data_class: String,
    pub provider: String,
    pub model: Option<String>,
}

impl SendProgram {
    /// The program for what the search for the engine found (Neovim, lib.nvim) and the setting.
    #[must_use]
    pub fn from_setup(setup: &Setup, env: &Env, setting: &ExplainSend) -> Self {
        let mut vars = child_env(env, None);
        // the policy comes from the file alone, whatever the environment of the hub holds
        vars.retain(|(name, _)| !name.eq_ignore_ascii_case(POLICY_VAR));
        if let Some(lib) = &setup.lib_dir {
            vars.push((
                OsString::from("AI_LIB_NVIM_DIR"),
                lib.value.clone().into_os_string(),
            ));
        }
        for name in &setting.pass_env {
            let taken = vars.iter().any(|(n, _)| n.eq_ignore_ascii_case(name));
            if let (false, true, Some(value)) = (taken, is_pass_name(name), env.get(name)) {
                vars.push((OsString::from(name), value.clone()));
            }
        }
        let script = setting.ai_nvim_dir.join("scripts").join("headless.lua");
        Self {
            program: setup.nvim.value.clone(),
            args: ["-n", "-i", "NONE", "--headless", "-u", "NONE", "-l"]
                .iter()
                .map(OsString::from)
                .chain(std::iter::once(script.into_os_string()))
                .collect(),
            env: vars,
            cwd: Some(setting.ai_nvim_dir.clone()),
            policy_file: setting.policy_file.clone(),
            data_class: setting.data_class.clone(),
            provider: setting.provider.clone(),
            model: setting.model.clone(),
        }
    }
}

/// Where a request goes, as the entry says before anything is sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub provider: String,
    /// None: the default of the provider.
    pub model: Option<String>,
}

impl Target {
    #[must_use]
    pub fn to_json(&self) -> Value {
        json!({ "provider": self.provider, "model": self.model })
    }
}

/// The answer to a request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answer {
    pub target: Target,
    pub text: String,
}

/// Why nothing came back.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SendError {
    /// This hub has no `explain_send` setting.
    Unavailable,
    /// A request is under way.
    Busy,
    /// The policy file cannot be used; the reason names no path.
    Policy(String),
    /// The entry said no (its `error` line): the policy, the request, the provider.
    Refused {
        kind: String,
        message: String,
    },
    Timeout,
    Cancelled,
    /// The child could not be started, or it answered nothing the hub understands.
    Failed(String),
}

/// What a message of the child may show: one bounded text without control characters.
fn clean(text: &str) -> String {
    text.chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
        .take(MAX_MESSAGE_CHARS)
        .collect::<String>()
        .trim()
        .to_owned()
}

/// The policy of the file, as one line for the environment of the child.
fn read_policy(file: &Path) -> Result<String, SendError> {
    let size = std::fs::metadata(file)
        .map_err(|_| SendError::Policy("the policy file cannot be read".to_owned()))?
        .len();
    if size > MAX_POLICY_BYTES {
        return Err(SendError::Policy("the policy file is too large".to_owned()));
    }
    let text = std::fs::read_to_string(file)
        .map_err(|_| SendError::Policy("the policy file cannot be read".to_owned()))?;
    match serde_json::from_str::<Value>(&text) {
        Ok(policy @ Value::Object(_)) => Ok(policy.to_string()),
        _ => Err(SendError::Policy(
            "the policy file is not a JSON object".to_owned(),
        )),
    }
}

/// What the lines of the child say: its target, its whole answer, or its refusal.
fn read_lines(stdout: &[u8]) -> Result<(Option<Target>, Option<String>), SendError> {
    let mut target = None;
    let mut text = None;
    for line in String::from_utf8_lossy(stdout).lines() {
        let Ok(Value::Object(event)) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        match event.get("type").and_then(Value::as_str) {
            Some("target") => {
                if let Some(provider) = event.get("provider").and_then(Value::as_str) {
                    target = Some(Target {
                        provider: clean(provider),
                        model: event.get("model").and_then(Value::as_str).map(clean),
                    });
                }
            }
            Some("done") => {
                text = Some(
                    event
                        .get("text")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_owned(),
                );
            }
            Some("error") => {
                return Err(SendError::Refused {
                    kind: clean(event.get("kind").and_then(Value::as_str).unwrap_or("")),
                    message: clean(event.get("message").and_then(Value::as_str).unwrap_or("")),
                });
            }
            Some("cancelled") => return Err(SendError::Cancelled),
            _ => {}
        }
    }
    Ok((target, text))
}

/// The one sender of the hub.
pub struct Sender {
    program: Option<SendProgram>,
    /// Ends the request under way.
    running: Mutex<Option<oneshot::Sender<()>>>,
}

/// Frees the place of the request under way when its call is over, however it ends.
struct Slot<'a>(&'a Sender);

impl Drop for Slot<'_> {
    fn drop(&mut self) {
        *self.0.lock() = None;
    }
}

impl Sender {
    #[must_use]
    pub fn new(program: Option<SendProgram>) -> Self {
        Self {
            program,
            running: Mutex::new(None),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Option<oneshot::Sender<()>>> {
        self.running.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The data class of a request, when sending is set up.
    #[must_use]
    pub fn data_class(&self) -> Option<&str> {
        self.program.as_ref().map(|p| p.data_class.as_str())
    }

    fn request(program: &SendProgram) -> serde_json::Map<String, Value> {
        let mut request = serde_json::Map::new();
        request.insert("v".to_owned(), json!(1));
        request.insert("data_class".to_owned(), json!(program.data_class));
        request.insert("provider".to_owned(), json!(program.provider));
        if let Some(model) = &program.model {
            request.insert("model".to_owned(), json!(model));
        }
        request
    }

    async fn call(
        program: &SendProgram,
        request: serde_json::Map<String, Value>,
        timeout: Duration,
    ) -> Result<(Option<Target>, Option<String>), SendError> {
        let policy = read_policy(&program.policy_file)?;
        let mut env = program.env.clone();
        env.push((OsString::from(POLICY_VAR), OsString::from(policy)));
        let mut start = Start::as_given("testing-hub explain send", &program.program)
            .args(&program.args)
            .env(Environment::Only(env));
        if let Some(cwd) = &program.cwd {
            start = start.cwd(cwd);
        }
        let mut line = Value::Object(request).to_string().into_bytes();
        line.push(b'\n');
        let output = child::run(Run {
            start,
            stdin: line,
            timeout,
            max_stdout: MAX_STDOUT,
            max_stderr: MAX_STDERR,
            leftovers: Leftovers::End,
        })
        .await;
        match output {
            Ok(output) => {
                let said = read_lines(&output.stdout)?;
                if said.0.is_none() && said.1.is_none() {
                    let code = output
                        .code
                        .map_or_else(|| "a signal".to_owned(), |c| format!("exit {c}"));
                    return Err(SendError::Failed(format!(
                        "the entry of ai.nvim ended without an answer ({code})"
                    )));
                }
                Ok(said)
            }
            Err(ProcError::Timeout(_)) => Err(SendError::Timeout),
            Err(ProcError::Spawn(_)) => Err(SendError::Failed(
                "the entry of ai.nvim could not be started".to_owned(),
            )),
            Err(_) => Err(SendError::Failed(
                "the entry of ai.nvim wrote more than an answer or broke off".to_owned(),
            )),
        }
    }

    /// Where a request would go: the entry is asked with `dry_run`, nothing is sent.
    ///
    /// # Errors
    ///
    /// [`SendError`]; a policy that does not let the class reach the provider is `Refused`.
    pub async fn target(&self) -> Result<Target, SendError> {
        let Some(program) = &self.program else {
            return Err(SendError::Unavailable);
        };
        let mut request = Self::request(program);
        request.insert("dry_run".to_owned(), json!(true));
        let (target, _) = Self::call(program, request, TARGET_TIMEOUT).await?;
        target.ok_or_else(|| SendError::Failed("the entry of ai.nvim named no target".to_owned()))
    }

    /// Send this request and wait for the whole answer.
    ///
    /// # Errors
    ///
    /// [`SendError`]; `Busy` while another request is under way.
    pub async fn send(&self, system: &str, prompt: &str) -> Result<Answer, SendError> {
        let Some(program) = &self.program else {
            return Err(SendError::Unavailable);
        };
        let cancel = {
            let mut guard = self.lock();
            if guard.is_some() {
                return Err(SendError::Busy);
            }
            let (tx, rx) = oneshot::channel::<()>();
            *guard = Some(tx);
            rx
        };
        let _slot = Slot(self);
        let mut request = Self::request(program);
        if !system.is_empty() {
            request.insert("system".to_owned(), json!(system));
        }
        request.insert("prompt".to_owned(), json!(prompt));
        request.insert(
            "timeout_ms".to_owned(),
            json!(u64::try_from(SEND_TIMEOUT.as_millis()).unwrap_or(u64::MAX)),
        );
        let said = tokio::select! {
            said = Self::call(program, request, SEND_TIMEOUT + START_SLACK) => said?,
            // the call is dropped here: its child and what it started end with it (`appkit_core::child`)
            _ = cancel => return Err(SendError::Cancelled),
        };
        match said {
            (Some(target), Some(text)) => Ok(Answer { target, text }),
            _ => Err(SendError::Failed(
                "the entry of ai.nvim ended before the whole answer".to_owned(),
            )),
        }
    }

    /// End the request under way; was there one?
    pub fn cancel(&self) -> bool {
        self.lock().take().is_some_and(|tx| tx.send(()).is_ok())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setting() -> ExplainSend {
        let dir = if cfg!(windows) { "C:\\src" } else { "/src" };
        ExplainSend {
            ai_nvim_dir: Path::new(dir).join("ai.nvim"),
            policy_file: Path::new(dir).join("policy.json"),
            data_class: "internal".to_owned(),
            provider: "ollama".to_owned(),
            model: Some("qwen3:8b".to_owned()),
            pass_env: vec!["AI_OLLAMA_HOST".to_owned()],
        }
    }

    #[test]
    fn a_setting_is_plain_words_whole_paths_and_names_of_variables() {
        assert_eq!(setting().validate(), Ok(()));
        type Change = Box<dyn Fn(&mut ExplainSend)>;
        let bad: Vec<Change> = vec![
            Box::new(|s| s.ai_nvim_dir = PathBuf::from("ai.nvim")),
            Box::new(|s| s.policy_file = PathBuf::from("../policy.json")),
            Box::new(|s| s.data_class = String::new()),
            Box::new(|s| s.data_class = "internal\"}".to_owned()),
            Box::new(|s| s.provider = "ollama claude".to_owned()),
            Box::new(|s| s.model = Some("a\nb".to_owned())),
            Box::new(|s| s.pass_env = vec!["AI_HEADLESS_POLICY".to_owned()]),
            Box::new(|s| s.pass_env = vec!["ai_headless_policy".to_owned()]),
            Box::new(|s| s.pass_env = vec!["A=B".to_owned()]),
            Box::new(|s| s.pass_env = vec!["1A".to_owned()]),
            Box::new(|s| s.pass_env = vec![String::new()]),
            Box::new(|s| s.pass_env = vec!["X".to_owned(); MAX_PASS_ENV + 1]),
        ];
        for (at, change) in bad.iter().enumerate() {
            let mut s = setting();
            change(&mut s);
            let why = s.validate().expect_err(&format!("case {at}"));
            assert!(why.starts_with("explain_send."), "{why}");
            assert!(!why.contains("src"), "no path in the reason: {why}");
        }
    }

    #[test]
    fn an_unknown_field_of_the_setting_is_refused() {
        let mut doc = serde_json::to_value(setting()).unwrap();
        doc["policy"] = json!({ "classes": {} });
        assert!(serde_json::from_value::<ExplainSend>(doc).is_err());
    }

    #[test]
    fn the_lines_of_the_child_are_its_target_its_answer_or_its_refusal() {
        let out = concat!(
            "{\"v\":1,\"type\":\"target\",\"provider\":\"ollama\",\"model\":\"qwen3\"}\n",
            "not json\n",
            "{\"v\":1,\"type\":\"delta\",\"text\":\"It \"}\n",
            "{\"v\":1,\"type\":\"done\",\"text\":\"It opens the file.\",\"usage\":{}}\n",
        );
        let (target, text) = read_lines(out.as_bytes()).unwrap();
        assert_eq!(
            target,
            Some(Target {
                provider: "ollama".to_owned(),
                model: Some("qwen3".to_owned())
            })
        );
        assert_eq!(text.as_deref(), Some("It opens the file."));

        let refused = "{\"v\":1,\"type\":\"error\",\"kind\":\"policy\",\"message\":\"class internal may not reach claude\\u0007\"}\n";
        assert_eq!(
            read_lines(refused.as_bytes()),
            Err(SendError::Refused {
                kind: "policy".to_owned(),
                message: "class internal may not reach claude".to_owned()
            })
        );
        assert_eq!(
            read_lines(b"{\"type\":\"cancelled\"}\n"),
            Err(SendError::Cancelled)
        );
        assert_eq!(read_lines(b""), Ok((None, None)));
    }

    #[test]
    fn a_long_message_of_the_child_is_cut() {
        let long = "x".repeat(MAX_MESSAGE_CHARS * 2);
        assert_eq!(clean(&long).chars().count(), MAX_MESSAGE_CHARS);
    }

    #[tokio::test]
    async fn without_a_program_nothing_is_sent() {
        let sender = Sender::new(None);
        assert_eq!(sender.target().await, Err(SendError::Unavailable));
        assert_eq!(sender.send("s", "p").await, Err(SendError::Unavailable));
        assert!(!sender.cancel());
        assert_eq!(sender.data_class(), None);
    }
}
