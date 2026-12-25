# testing-desktop (Rust-Hub + Svelte-Oberfläche zu testing.nvim)

Die CI (`ci.yml`) läuft auf GitHub-gehosteten Runnern (kein `pull_request`-Trigger): `plan`, `hygiene`, `lock-age`,
`ui` und `rust-linux` (launch, sheetstep, engine gegen die gepinnte Engine) auf Linux, `rust`, `mobile` und `e2e` auf
Windows; Rolling-Bau
und Release bauen ihren Windows-Teil auf dem selbst gehosteten Windows-Runner (siehe `docs/RELEASING.md`). Hub und Oberfläche werten keine Ergebnisse selbst aus und starten
nichts Eigenes: alles kommt aus der Engine (`testing.nvim`, Verträge `testing-export/1`, `testing-sheet-session/1`,
`testing-ci-release/1`), die Seite zeigt nur. Was der Hub startet, ist die Kommandozeile der Engine mit festem argv
(`docs/SECURITY.md`, Abschnitt "What is the testing hub's own").

## Bauen und prüfen (vor "fertig")

Dieselben Schritte wie `.github/workflows/ci.yml`, in dieser Reihenfolge (die Seite vor dem Binary: es bettet
`ui/dist` ein, `ui/e2e/hub.ts` lehnt ein Binary mit älterer Seite ab):

```
cd ui && pnpm install --frozen-lockfile && pnpm check && pnpm lint:css && pnpm test && pnpm build && pnpm mobile:build && cd ..
cargo fmt --all --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
cargo fmt --manifest-path mobile/Cargo.toml --check   # testing mobil: eigener Cargo-Workspace (eigenes [workspace])
cargo clippy --manifest-path mobile/Cargo.toml --all-targets --locked -- -D warnings  # braucht ui/dist-mobile (oben)
cargo test --manifest-path mobile/Cargo.toml --locked
python tools/check-appkit-pin.py --lock mobile/Cargo.lock
python -m unittest discover -s tools -p "test_*.py"
python tools/check-control-chars.py
python tools/check-color-literals.py --tokens ui/src/palette.css
python tools/check-lock-age.py --min-days 7     # fragt crates.io; beim ersten Lauf eines frischen Worktrees Minuten
python tools/check-appkit-pin.py
python tools/check-process-starts.py           # jeder Prozessstart über appkit_core::child (neue Dateien vorher `git add -N`)
cargo build --locked
cd ui && pnpm e2e                                # echtes Binary, echte Engine, axe hell und dunkel
cd ui && pnpm web:build && pnpm web:e2e          # testing.html auf file://, keine Anfrage, keine CSP-Verletzung
```

Dazu die Testblätter wie der CI-Job `ui` (aus dem Repo-Root, `--strict`):
`nvim -n -i NONE --headless -u NONE -l <testing.nvim>/scripts/testing.lua sheets run --all --root . --engine browser --strict`
mit `TESTING_TRUST=1` und `LIB_NVIM_DIR`.

- Prüftakt mit `testing ci commit` (`.testing.lua`): das Standardprofil `full` enthält **weder e2e noch Blätter**
  (Lint, Unit, Builds, Rust-Tests), die gehostete CI fährt beides. Vor einem Push, der `ui/` ändert (samt `ui/src/web`,
  `ui/e2e`, `ui/e2e-web`), den Hub (`crates/testing-hub`, er liefert der Seite ihre Daten) oder Blätter
  (`TESTS/sheets`), darum zusätzlich `testing ci commit HEAD --base=@{upstream} --profile=browser`: Hub- und Web-e2e
  und die Testblätter der Engine `browser` mit `--strict` (Schritt `sheets`, in-process, mit der gepinnten Engine des
  Baums); ein eigener Blattlauf ist dann nicht nötig. Ein CLEAN von `full` allein reicht nicht:
  `testing-desktop@9fe48cf` (e2e) und `@9f9ed17` (Blatt `release-assistant`) waren so CLEAN und in der CI rot.
- Umgebung für Engine- und Browser-Tests: `TESTING_ENGINE_DIR`, `LIB_NVIM_DIR`, `TASKS_NVIM_DIR` (der Blattlauf mit
  Vault in `tests/engine.rs`), `TESTING_HUB_REQUIRE_ENGINE=1`. Ohne
  die letzte werden Tests mit Engine **still übersprungen** und die Suite ist grün, ohne etwas geprüft zu haben.
- Gegen den **gepinnten** Stand testen, nicht gegen den Haupt-Checkout der Engine (der hinkt `origin` oft hinterher
  oder trägt lokale Commits anderer Sitzungen): eigener Git-Worktree je Repo auf dem Commit aus `engine.lock`
  (`git -C E:/repos/testing.nvim worktree add --detach <pfad> <commit>`, ebenso lib.nvim mit `lib_commit` und
  tasks.nvim mit `tasks_commit`).
- Ein frischer Worktree hat kein `ui/node_modules`: `pnpm --dir ui install --frozen-lockfile` (pnpm linkt aus seinem Store,
  Sekunden), nie das `node_modules` eines anderen Checkouts borgen (sein Kit kann älter als der Pin sein). `pnpm check`,
  `test` und `build` brechen vorher ab, wenn das installierte Kit nicht das der `ui/pnpm-lock.yaml` ist
  (`tools/check-installed-kit.mjs`, auch nach einem Pull, der den Pin hob; Test: `node --test tools/check-installed-kit.test.mjs`).
- Ein frischer Worktree braucht ein eigenes `pnpm install` und einen eigenen `cargo build`; den `target`-Ordner des
  Haupt-Checkouts nie mitbenutzen. `pnpm e2e` nimmt das Binary aus dem Target-Ordner, den `cargo metadata` nennt
  (`CARGO_TARGET_DIR`, `CARGO_BUILD_TARGET_DIR`, `build.target-dir` einer `.cargo/config.toml`; `ui/e2e/exe.ts`), ohne
  cargo aus `CARGO_TARGET_DIR` bzw. `target/debug`: dieselbe Umgebung für `cargo build` und `pnpm e2e` nehmen.
- Die Integrationstests von testing-hub sind **ein** Programm: eine neue Testdatei kommt nach
  `crates/testing-hub/tests/it/` und als `mod <name>;` in `tests/it/main.rs` (geteilte Helfer: `use crate::common;`,
  ein Makro, das `crate::<Typ>` sucht, bekommt `super::<Typ>`), nie direkt nach `tests/` (jede Datei dort ist ein
  eigenes Programm, und cargo lässt die Programme nacheinander laufen). Einzeln: `cargo test -p testing-hub --test it
  <modul>::`. Eigene Programme bleiben nur `window_program.rs` (Profil `release-test`) und `engine.rs` (setzt die
  Prioritätsklasse seines Prozesses, die für alle Tests im Programm und ihre Neovims gälte).
- Ein Fix ohne Test, der ohne den Fix rot wird, gilt nicht als fertig (Sabotage-Probe: Fix kurz entfernen).
- Die Maschine ist der Engpass (mehrere Sitzungen, die Runner laufen auf demselben Rechner): schwere Läufe
  (`cargo test`, `pnpm e2e`) nacheinander und im Hintergrund. Unter Last flackern einzelne Tests: erst einzeln
  wiederholen und den Trace lesen (`ui/test-results*/`), dann ändern.
- Ausnahme von der niedrigen Priorität: `pnpm e2e` hebt sich unter Windows vor dem Start des Hubs selbst auf Normal
  (`ui/e2e/priority.ts`, geprüft von `e2e/priority.spec.ts`), ebenso jeder Test von `tests/engine.rs` in seiner
  Fixture (`crates/test-priority`, die einzige Crate mit `unsafe`: nur Dev-Abhängigkeit, nie im ausgelieferten
  Programm), auch wenn sie über den Starter mit niedriger Priorität laufen. Ein BelowNormal-Prozess bekommt unter Windows keine CPU, solange Prozesse normaler Priorität jeden Kern füllen,
  und Hub und Engine erben die Priorität: ein Engine-Aufruf von 0,2 s dauerte so bis zu 78 s (24 Brenner auf 12
  Kernen, 2026-11-29), bei Normal 3–5 s. Gegen dieses Verhungern hilft keine längere Wartezeit.
- Der Hosted-CI-Lauf eines Pushs auf main erscheint bei GitHub manchmal erst zehn Minuten später. Vor einem
  Handstart (`workflow_dispatch`) so lange warten, sonst läuft die CI doppelt.

## appkit (der geteilte Unterbau)

- Wächter, Pairing, Engine-Naht, Sicherheitsmatrix, Seiten-Bausteine (`appkit-ui`), Web-Variante (`appkit-web`) und
  Release-Kit kommen aus [appkit](https://github.com/WKDSteve/appkit) (`E:/repos/appkit`), gepinnt per Tag an allen
  Stellen: `Cargo.toml` (`[workspace.dependencies]`), `ui/package.json` (`github:WKDSteve/appkit#vX.Y.Z&path:ui-kit`
  bzw. `web-kit`) und die `uses: WKDSteve/appkit/release-kit/...@<sha>` in `rolling.yml` und `release.yml`.
  `python tools/check-appkit-pin.py` prüft, dass alle auf denselben Commit zeigen.
  After every `pnpm add`/`pnpm update` in `ui/` run `python <appkit>/ci-kit/check_pnpm_resolution.py --lock
  ui/pnpm-lock.yaml` (the CI step `ci-kit/pnpm-resolution` runs the same): pnpm 10 can rewrite the `resolution:` of the
  kit packages in `pnpm-lock.yaml` without `path:` (it works locally, a fresh `--frozen-lockfile` install extracts the
  whole appkit repository); restore the lines from the base lock. It does not demand `gitHosted: true` or `integrity`:
  pnpm 10.29.2 writes `{path, tarball}`.
- Eine Änderung am Kit geht erst durch appkit (CI grün, neues Tag), dann hier das Tag heben. Für alle Apps auf einmal:
  `python tools/bump-apps.py vX.Y.Z` in appkit.
- Gleichzeitig an appkit und hier arbeiten: `[patch."https://github.com/WKDSteve/appkit"]` nur in einer **nicht
  eingecheckten** `.cargo/config.toml`. Ein `[patch]` schreibt `Cargo.lock` um: nie so committen.

## Vertrag mit der Engine

- `engine.lock` pinnt testing.nvim, lib.nvim und tasks.nvim (nur für die Tests) per Commit, und nur auf einen Commit, der auf `origin/main` liegt
  (nie `rev-parse HEAD` eines lokalen Checkouts: die CI scheitert mit "not our ref").
- Kopien der Engine liegen hier byte-genau und werden in `crates/testing-hub/tests/it/golden_copy.rs` gegen den
  gepinnten Commit verglichen: die Goldens unter `crates/testing-hub/tests/fixtures/golden*`, `ui/src/lib/contract.d.ts`,
  `ui/src/web/testing-export.schema.json` und `ui/src/web/testing-sheet-session.schema.json`. Nach einem Sprung des
  Pins alle aus dem neuen Commit holen (`git show <commit>:<pfad>`, LF) und `pnpm web:gen` laufen lassen: die
  Prüfungen der Web-Variante sind vorab kompilierter Ajv-Code (`validate*.generated.js`, die CSP erlaubt kein eval);
  `ui/web/web.test.mjs` fällt rot, wenn sie nicht zum Schema passen.
- Ändert sich ein Vertrag oder fehlt der Engine ein Schritt: **Engine zuerst** (eigener Worktree, Spec, Doku,
  `testing ci land`, siehe `CLAUDE.md` von testing.nvim), dann hier den Pin heben (eigener `chore(engine)`-Commit).
- Ein Vertrag lässt Felder zu, die die Engine schreibt, aber eine Aufzeichnung weglässt (`root` in `start` von
  `events.jsonl`): die Prüfung setzt solche Felder vor dem Prüfen ein, statt das Schema zu lockern.

## Sicherheit (was nicht verhandelbar ist)

- Jede Route steht in `ROUTES` (`crates/testing-hub/src/routes.rs`); nur so probiert die Sicherheitsmatrix sie ohne
  Sitzung. Keine Route daneben.
- Was ein Telefon erreicht, steht allein in `phone::DEVICE_ROUTES`; die Tests in `phone.rs` halten fest, dass kein
  Telefon einen Schrittlauf, einen Lauf einer Suite, den Freigabe-Assistenten oder den Event-Stream erreicht, und dass
  keine Route des Hubs einer Wurzel vertraut oder einen Befehl einer Anfrage ausführt. Der Freigabe-Assistent für die
  PC-Sitzung ist so gewollt (entschieden 2026-11-14).
- Der Hub baut nichts der Engine nach: keine eigene Liste geprüfter Commits, keine eigene GitHub-Abfrage zu einem
  Commit, keine eigene KI-Anfrage. Kein Schlüssel eines Modells im Hub; gesendet wird eine KI-Anfrage nur über den
  Headless-Einstieg von ai.nvim, und erst nachdem die Seite Anfrage und Ziel gezeigt hat (PRIN-60).
- Eine echte Freigabe (`testing ci release ... --yes`, `POST /api/testing/release`) löst eine Sitzung nie selbst aus:
  sie ändert die Liste dieses Rechners. Getestet wird gegen `tests/fixtures/fake-release.lua`.
- Das Kit bricht jede Anfrage nach 30 s ab (`Limits::request_timeout`): was länger dauern kann (eine Freigabe), läuft
  im Hintergrund und wird über eine eigene Route abgefragt.

## Browser-Tests (Playwright)

- Die Hub-Tests (`pnpm e2e`) nehmen je Lauf einen freien Port (`TESTING_E2E_PORT` erzwingt einen) und einen eigenen
  Vault unter dem Temp-Ordner; `TESTING_RUNNER_ROOT` zeigt dort auf einen leeren Ordner, nie auf die echte Liste.
- Die Schritte des Freigabe-Assistenten, die GitHub brauchen, sind in `ui/e2e/release.spec.ts` per `page.route`
  nachgestellt; der erste Schritt geht durch die echte Engine.
- Die Zwischenablage darf die Seite schreiben, aber im Test nicht lesen (Permissions-Policy): `writeText` per
  Init-Skript mitschneiden statt `readText`.
- `getByText('Screen')` und ähnliche kurze Wörter treffen auch Erklärtexte: `{ exact: true }` nehmen.
- testing-web: `ui/e2e-web/page.ts` baut den Ordner nach (`fakePicker`), Binärdateien als `base64:`-Text (`binary()`).
  Jeder Test prüft, dass die Seite keine Anfrage stellt und die CSP nicht verletzt (`clean`).
- `pnpm web:e2e` läuft `readonly` und `engines` auch in Playwrights Firefox und WebKit
  (`pnpm exec playwright install firefox webkit`). Fehlt lokal einer der beiden, entfällt sein Projekt, und der Lauf
  sagt es in einer Zeile (`n/a  firefox: …`, `ui/e2e/webProjects.ts`); Chrome läuft immer. Unter `CI` oder
  `GITHUB_ACTIONS` entfällt nichts: dort ist ein fehlender Browser rot. Aus der Claude-App startet Firefox
  aus `%LOCALAPPDATA%\ms-playwright` nicht (Side-by-side-Fehler, `mozglue`), weil die App AppData umleitet: für
  Installation und Lauf `PLAYWRIGHT_BROWSERS_PATH` auf `ui/node_modules/.cache/ms-playwright` setzen; die CI nimmt
  den Tool-Cache des Runners.

## Web platform

- Browser Support: Baseline Widely available (`.mwgrc`, `browserslist`). `pnpm lint:css` (in `ui/`, a CI gate) checks every CSS
  feature of `ui/src` against it with Biome's `useBaseline` (`ui/biome.jsonc`, exact devDependency): a newer feature stands
  behind `@supports` (not checked inside), an exception needs its fallback next to it and a reason. Newer features only behind feature detection
  with a fallback; polyfills where browsers still in use need them (rather one too many), run only after the check: dynamic `import()`, or bundled in a `file://` page.
- Before writing or changing HTML, CSS or client-side JS, use the `modern-web-guidance` skill (`search` → `retrieve` →
  verify). Not for Rust, backend, CI or build config.
- For open-ended modernisation: `npx -y modern-web-guidance@latest legacy-scan ui/src --json`, check each finding
  against `keepWhen`/`dropWhen`.
- Rules: the maintainer's ruleset for the web platform (private, so not named or cited here by id).
- The `browserslist` in `ui/package.json` is read by no build tool today (no autoprefixer/PostCSS); what Vite emits is
  set by `build.target: 'es2022'` in `ui/vite.config.ts`.
- `cd ui && pnpm lint:legacy` is a CI gate: the legacy scan of the pinned scanner (an exact devDependency of `ui`, the
  policy of `ui/pnpm-workspace.yaml` applies) finds nothing beyond `ui/lint/legacy-scan.baseline.json`. A new finding is
  fixed, or goes there with its reason; a new version of the scanner renews the file in the same commit.
  `.claude/settings.json` turns the tool's telemetry off and allows only `npx -y modern-web-guidance@latest *`.

## Nie

- Den Hub nicht aus einer Claude-Sitzung installieren oder starten (`testing-hub install|start|autostart`): die
  Claude-App leitet AppData und HKCU um.
- Keinen Workflow anstoßen, der etwas veröffentlicht (`web.yml`, `release.yml`, `rolling.yml`).
- Keine Pull Requests: fertig, committen, pullen, auf `main` pushen (`git push origin HEAD:main`). Vor dem Push
  `git log origin/main..HEAD` ansehen. Keine Co-Autorenschaft von Claude, Commits signiert.
- Git: In einer Cloud-Sitzung (`CLAUDE_CODE_REMOTE` gesetzt) nie auf `main` pushen, nur auf den eigenen Branch `claude/…`; gelandet wird lokal per Rebase, der Geräteschlüssel signiert dabei (`GIT-09`). Das „auf main pushen“ (`GIT-01`) gilt nur lokal.
