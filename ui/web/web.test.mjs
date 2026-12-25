// The packing of the web page, the check it runs, and what its sources may not do. Node's file system and the built
// pieces only: the page itself is tested by opening it (e2e-web/).

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { bare, compiled, GENERATED, generate, generateSession, lean, SCHEMA, SESSION_GENERATED, SESSION_SCHEMA } from './gen-validate.mjs';
import { assemble, CSP, verifyShell } from './pack.mjs';
import { WEB_DICTIONARIES } from '../src/lib/i18n-web';
import validate from '../src/web/validate.generated.js';
import validateSession from '../src/web/validate-session.generated.js';

const here = dirname(fileURLToPath(import.meta.url));
const WEB_SRC = join(here, '..', 'src', 'web');
const GOLDEN = join(here, '..', '..', 'crates', 'testing-hub', 'tests', 'fixtures');

/** The sources of the page's own: what the tests of this folder and the generated check are not. */
function sources() {
  return readdirSync(WEB_SRC)
    .filter((n) => /\.(ts|svelte)$/.test(n) && !n.includes('.test.') && !n.includes('.generated.'))
    .map((name) => ({ name, text: readFileSync(join(WEB_SRC, name), 'utf8') }));
}

// ajv compiles a validator of some 280 KB here: under 200 ms on its own, past the 5 s of vitest on a machine whose
// cores are all busy (a full ci commit next to other runs). The time a generator test may take.
const GENERATING = 60_000;

/** A source without its comments, which may name what the code does not do. */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

/** `doc` with one value changed, for every value in it (the first two of a list): gone, or one of a wrong kind. */
function* broken(doc) {
  const places = [];
  (function walk(value, path) {
    if (value === null || typeof value !== 'object') return;
    const keys = Array.isArray(value) ? [...value.keys()].slice(0, 2) : Object.keys(value);
    for (const key of keys) {
      places.push([...path, key]);
      walk(value[key], [...path, key]);
    }
  })(doc, []);
  for (const path of places) {
    for (const wrong of [undefined, null, -7, '', {}, []]) {
      const copy = structuredClone(doc);
      const parent = path.slice(0, -1).reduce((at, key) => at[key], copy);
      if (wrong !== undefined) parent[path.at(-1)] = wrong;
      else if (Array.isArray(parent)) continue;
      else delete parent[path.at(-1)];
      yield copy;
    }
  }
}

describe('the packed page', () => {
  const html = assemble({ css: 'body{color:red}', js: 'console.log(1)', parts: { core: Buffer.from('core') }, build: 'test' });

  it('holds its script and style inline and passes the check of the shell', () => {
    expect(verifyShell(html)).toEqual([]);
    expect(html).toContain('console.log(1)');
    expect(html).toContain('<title>testing</title>');
  });

  it('forbids every request and any worker; WASM is allowed for the core, eval is not', () => {
    for (const rule of ["default-src 'none'", "connect-src 'none'", "base-uri 'none'", "form-action 'none'"]) {
      expect(CSP).toContain(rule);
    }
    expect(CSP).toContain("script-src 'unsafe-inline' 'wasm-unsafe-eval';");
    expect(CSP.replace("'wasm-unsafe-eval'", '')).not.toContain('unsafe-eval');
    expect(CSP).not.toContain('worker-src');
    expect(html).toContain(CSP.replaceAll("'", '&#39;').length > 0 ? 'Content-Security-Policy' : '');
  });

  it("demands Trusted Types with Svelte's policy and no other", () => {
    expect(CSP).toContain("require-trusted-types-for 'script'");
    expect(CSP.split('; ')).toContain('trusted-types svelte-trusted-html');
  });

  it('carries the core as its one part', () => {
    expect(html).toContain('<script id="core" type="application/octet-stream">');
    expect(() => assemble({ css: '', js: '', parts: {}, build: 'test' })).toThrow(/core/);
  });

  it('is refused when its shell names a file', () => {
    const bad = html.replace('</head>', '<script src="https://example.com/x.js"></script></head>');
    expect(verifyShell(bad).length).toBeGreaterThan(0);
  });
});

describe('the check of the documents', () => {
  it('ship no words for a person: neither those of the schema nor the messages of Ajv', () => {
    for (const code of [generate(), generateSession()]) {
      expect(code).not.toMatch(/["']?description["']?:\s*"/);
      expect(code).not.toContain(',message:');
    }
    // a field of a document may be called like one of the words, and data stays as it is
    expect(
      bare({ title: 'T', description: 'D', required: ['title'], properties: { title: { type: 'string', description: 'x' }, d: { enum: [{ title: 'kept' }] } }, anyOf: [{ title: 'y', type: 'null' }] }),
    ).toEqual({ required: ['title'], properties: { title: { type: 'string' }, d: { enum: [{ title: 'kept' }] } }, anyOf: [{ type: 'null' }] });
  }, GENERATING);

  it('judge as Ajv does, with the same place and rule, though their errors carry nothing else', () => {
    const read = (doc) => JSON.parse(readFileSync(join(GOLDEN, doc), 'utf8'));
    const lines = readFileSync(join(GOLDEN, 'recording/events.jsonl'), 'utf8').split('\n').filter((l) => l.trim() !== '');
    const said = (errors) => (errors ?? []).map(({ instancePath, keyword }) => ({ instancePath, keyword }));
    const checks = [
      { own: validate, full: compiled(SCHEMA, true).validate, docs: ['golden-export/testing-export.json', 'golden-export/fleet.json', 'golden-export/repos/alpha.nvim-356bf237c7fc.json', 'golden/findings.json'].map(read) },
      { own: validateSession, full: compiled(SESSION_SCHEMA).validate, docs: lines.map((l) => JSON.parse(l)) },
    ];
    for (const { own, full, docs } of checks) {
      let refused = 0;
      for (const doc of docs) {
        for (const subject of broken(doc)) {
          const ok = full(subject);
          if (own(subject) !== ok || JSON.stringify(own.errors ?? []) !== JSON.stringify(said(full.errors))) {
            expect({ ok: own(subject), errors: own.errors ?? [] }).toEqual({ ok, errors: said(full.errors) });
          }
          if (!ok) refused++;
        }
      }
      expect(refused).toBeGreaterThan(100);
    }
  }, GENERATING);

  it('lose the unread fields of an error whole, and an error of an unknown form stops the generator', () => {
    const error = String.raw`e = {instancePath,schemaPath:"#/a",keyword:"pattern",params:{pattern: "^}\"{2}$", of: {n: 1}}};f({});`;
    expect(lean(error)).toBe('e = {instancePath,keyword:"pattern"};f({});');
    expect(() => lean('e = {instancePath,keyword:"type",schemaPath:"#/a",params:{}}')).toThrow(/form/);
    expect(() => lean('e = {instancePath,schemaPath:"#/a",keyword:"type",params:{')).toThrow(/does not end/);
    expect(() => lean('e = {instancePath,schemaPath:"#/a",keyword:"type",params:{type: "x')).toThrow(/does not end/);
  });

  it('is what the generator writes from the schema: a new schema needs `pnpm web:gen`', () => {
    expect(readFileSync(GENERATED, 'utf8').replaceAll('\r\n', '\n')).toBe(generate().replaceAll('\r\n', '\n'));
  }, GENERATING);

  it('needs nothing at run time: no require, no eval', () => {
    for (const file of [GENERATED, SESSION_GENERATED]) {
      const text = readFileSync(file, 'utf8');
      expect(text).not.toMatch(/\brequire\(/);
      expect(text).not.toMatch(/\bnew Function\b|\beval\(/);
    }
  });

  it('of a line of a recording is what the generator writes from its schema too', () => {
    expect(readFileSync(SESSION_GENERATED, 'utf8').replaceAll('\r\n', '\n')).toBe(generateSession().replaceAll('\r\n', '\n'));
  }, GENERATING);

  it('takes every line of a recorded run (with the root the recording leaves out) and refuses what is none', () => {
    const lines = readFileSync(join(GOLDEN, 'recording/events.jsonl'), 'utf8')
      .split('\n')
      .filter((l) => l.trim() !== '');
    expect(lines.length).toBeGreaterThan(10);
    for (const line of lines) {
      const doc = JSON.parse(line);
      const subject = doc.event === 'start' ? { ...doc, root: '' } : doc;
      expect(validateSession(subject), `${line.slice(0, 80)}: ${JSON.stringify(validateSession.errors)}`).toBe(true);
    }
    const end = JSON.parse(lines.at(-1));
    expect(validateSession({ ...end, status: 'maybe' })).toBe(false);
    expect(validateSession({ ...end, schema: 'testing-sheet-session/2' })).toBe(false);
    expect(validateSession({ schema: 'testing-sheet-session/1' })).toBe(false);
    expect(validateSession(null)).toBe(false);
    // An event a newer engine adds is for a newer reader: it passes, and the page ignores it.
    expect(validateSession({ schema: 'testing-sheet-session/1', event: 'something-new', x: 1 })).toBe(true);
  });

  it('takes every golden document', () => {
    const docs = [
      'golden/fleet.json',
      'golden/repo.json',
      'golden/hello.json',
      'golden/findings.json',
      'golden-export/testing-export.json',
      'golden-export/fleet.json',
      'golden-export/links.json',
      'golden-export/repos/alpha.nvim-356bf237c7fc.json',
      'golden-export/repos/beta.nvim-ac6d3a4ece7f.json',
      'golden-export/repos/gamma.nvim-bed2b5150df9.json',
    ];
    for (const doc of docs) {
      const ok = validate(JSON.parse(readFileSync(join(GOLDEN, doc), 'utf8')));
      expect(ok, `${doc}: ${JSON.stringify(validate.errors)}`).toBe(true);
    }
  });

  it('reads a document of a newer engine: a field it does not know is ignored, in the head, a row and below', () => {
    // testing-export/1 grows within v1 (docs/OUTPUT-FORMATS.md of testing.nvim, "Rules for a reader")
    const fleet = JSON.parse(readFileSync(join(GOLDEN, 'golden-export/fleet.json'), 'utf8'));
    const [row, ...rest] = fleet.repos;
    const newer = {
      ...fleet,
      extra: 1,
      classes: { ...fleet.classes, later: true },
      repos: [{ ...row, ci_later: { origin: 'wsl' }, head: { ...row.head, signed: true }, counts: { ...row.counts, slow: 2 } }, ...rest],
    };
    expect(validate(newer), JSON.stringify(validate.errors)).toBe(true);
    const repo = JSON.parse(readFileSync(join(GOLDEN, 'golden-export/repos/alpha.nvim-356bf237c7fc.json'), 'utf8'));
    expect(validate({ ...repo, later: [1, 2] }), JSON.stringify(validate.errors)).toBe(true);
    const manifest = JSON.parse(readFileSync(join(GOLDEN, 'golden-export/testing-export.json'), 'utf8'));
    expect(validate({ ...manifest, later: 'x' }), JSON.stringify(validate.errors)).toBe(true);
  });

  it('knows ci_commit and ci_proof of a row (capability ci_commit of the pinned engine)', () => {
    const fleet = JSON.parse(readFileSync(join(GOLDEN, 'golden-export/fleet.json'), 'utf8'));
    const [row, ...rest] = fleet.repos;
    expect(row.ci_commit?.verdict).toBe('clean');
    expect(row.ci_proof?.origin).toBe('snapshot');
    const withRow = (r) => ({ ...fleet, repos: [r, ...rest] });
    expect(validate(withRow(row)), JSON.stringify(validate.errors)).toBe(true);
    expect(validate(withRow({ ...row, ci_commit: null, ci_proof: null }))).toBe(true);
    // the validator was made from the schema that has them: a wrong one is refused, not taken as unknown
    expect(validate(withRow({ ...row, ci_commit: 7 }))).toBe(false);
    expect(validate(withRow({ ...row, ci_commit: { ...row.ci_commit, verdict: 'great' } }))).toBe(false);
    expect(validate(withRow({ ...row, ci_proof: { ...row.ci_proof, origin: 'cloud' } }))).toBe(false);
  });

  it('holds a field it knows to its rules, also next to one it does not know', () => {
    const fleet = JSON.parse(readFileSync(join(GOLDEN, 'golden-export/fleet.json'), 'utf8'));
    const [row, ...rest] = fleet.repos;
    const withRow = (r) => ({ ...fleet, extra: 1, repos: [r, ...rest] });
    expect(validate(withRow({ ...row, later: 1 }))).toBe(true);
    // a known field of the wrong type, a required one missing, an absolute path in the export form
    expect(validate(withRow({ ...row, later: 1, name: 7 }))).toBe(false);
    expect(validate(withRow({ ...row, later: 1, head: { ...row.head, sha: 7 } }))).toBe(false);
    const { key: _key, ...noKey } = row;
    expect(validate(withRow({ ...noKey, later: 1 }))).toBe(false);
    expect(validate(withRow({ ...row, root: 'C:/repos/alpha.nvim' }))).toBe(false);
    expect(validate({ ...fleet, extra: 1, root: 'C:/repos' })).toBe(false);
    // a document of no kind this version knows
    expect(validate({ ...fleet, kind: 'later' })).toBe(false);
  });

  it('refuses what breaks the contract', () => {
    const fleet = JSON.parse(readFileSync(join(GOLDEN, 'golden-export/fleet.json'), 'utf8'));
    expect(validate({ ...fleet, schema: 'testing-export/2' })).toBe(false);
    expect(validate({ ...fleet, repos: 'x' })).toBe(false);
    const { digest: _digest, ...noDigest } = fleet;
    expect(validate(noDigest)).toBe(false);
    expect(validate(null)).toBe(false);
    expect(validate([])).toBe(false);
  });
});

describe('the workflow that publishes the page', () => {
  const workflow = readFileSync(join(here, '..', '..', '.github', 'workflows', 'web.yml'), 'utf8');

  it('starts on a tag, by hand and after a green CI run of a push to main, and from main or a tag only: it has the rights of the maintainer', () => {
    const on = /^on:\n([\s\S]*?)^permissions:/m.exec(workflow)?.[1] ?? '';
    expect(on).toContain('tags: ["v*"]');
    expect(on).toContain('workflow_dispatch');
    expect(on).not.toMatch(/pull_request|schedule/);
    // A CI run: only of this workflow, on main.
    expect(on).toMatch(/workflow_run:\n\s+workflows: \[ci\]\n\s+types: \[completed\]\n\s+branches: \[main\]/);
    expect(on.match(/branches/g)).toHaveLength(1);
    // And only a green one, of a push, of this repository (a fork's run would have the maintainer's rights).
    const decide = workflow.slice(workflow.indexOf('  decide:'), workflow.indexOf('  publish:'));
    expect(decide).toContain("github.event.workflow_run.event == 'push'");
    expect(decide).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(decide).toContain('github.event.workflow_run.head_repository.full_name == github.repository');
    expect(workflow).toContain('refs/heads/main | refs/tags/v*)');
  });

  it('publishes only what the decision names, and builds it from that commit', () => {
    const publish = workflow.slice(workflow.indexOf('  publish:'));
    expect(publish).toContain("if: ${{ needs.decide.outputs.go == 'true' }}");
    expect(publish).toContain('ref: ${{ needs.decide.outputs.sha }}');
    expect(workflow).toContain('node tools/web-decide.mjs');
  });

  it('reads the published commit from the last commit of the page, not of the repository (its README has commits too)', () => {
    const published = workflow.slice(workflow.indexOf('- id: published'), workflow.indexOf('- id: green'));
    expect(published).toContain('log -1 --format=%s HEAD -- testing.html');
    expect(published).not.toMatch(/--depth/);
  });

  it('holds no secret, and pins its actions by commit', () => {
    expect(workflow).not.toMatch(/secrets\.|GITHUB_TOKEN/);
    for (const [, ref] of workflow.matchAll(/uses:\s*\S+@(\S+)/g)) expect(ref).toMatch(/^[0-9a-f]{40}$/);
  });

  it('tests before it publishes, and adds nothing but the page and its sums', () => {
    const at = (text) => workflow.indexOf(text);
    expect(at('pnpm test')).toBeGreaterThan(-1);
    expect(at('pnpm test')).toBeLessThan(at('pnpm web:build'));
    expect(at('pnpm web:build')).toBeLessThan(at('pnpm web:e2e'));
    expect(at('pnpm web:e2e')).toBeLessThan(at('Publish to testing-web'));
    // the page goes in through tools/web-publish.mjs, which stages the page, its sums and the attribute for the hook
    expect(workflow).toContain('node tools/web-publish.mjs');
    expect(workflow).not.toMatch(/git add (-A|\.)/);
    const publisher = readFileSync(join(here, '..', '..', 'tools', 'web-publish.mjs'), 'utf8');
    expect(publisher).not.toMatch(/"add",\s*"(-A|\.)"/);
    expect(publisher).toContain('"add", "--", ".gitattributes", "testing.html", "SHA256SUMS"');
    // never around the hook (FALLEN-01): the attribute is the way it names
    const code = (workflow + publisher).split('\n').filter((l) => !/^\s*(#|\/\/)/.test(l)).join('\n');
    expect(code).not.toMatch(/ALLOW_CONTROL_CHARS\s*=|--no-verify/);
  });

  it('puts the name of a ref into no script: it is an environment variable there', () => {
    const run = workflow.slice(workflow.indexOf('Publish to testing-web'));
    expect(run).toContain('REF_NAME: ${{ github.ref_name }}');
    expect(run.slice(run.indexOf('run: |'))).not.toContain('${{');
  });
});


describe('the words of the way in', () => {
  it('has a word for every reason a folder is refused', () => {
    const entry = readFileSync(join(WEB_SRC, 'entry.ts'), 'utf8');
    const source = readFileSync(join(WEB_SRC, 'folder-source.ts'), 'utf8');
    const words = (text, name) => [...new RegExp(`${name}[^;]*;`).exec(text)[0].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    const codes = [...words(entry, "code: "), ...words(source, 'type ExportProblem =')];
    expect(codes).toEqual(expect.arrayContaining(['cancelled', 'gone', 'no_manifest', 'invalid']));
    for (const code of codes) {
      for (const lang of ['en', 'de']) expect(WEB_DICTIONARIES[lang][`web.notice.${code}`], `${lang}: ${code}`).toBeTruthy();
    }
  });
});

describe('the sources of the page', () => {
  it('have sources to look at', () => {
    expect(sources().map((s) => s.name)).toEqual(expect.arrayContaining(['folder-source.ts', 'entry.ts', 'folder.ts', 'WebPage.svelte']));
  });

  it('reach no network: no fetch, XMLHttpRequest, WebSocket or EventSource', () => {
    for (const { name, text } of sources()) {
      expect(code(text), name).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon/);
    }
  });

  it('open only the database of this page', () => {
    const folder = readFileSync(join(WEB_SRC, 'folder.ts'), 'utf8');
    expect(folder).toMatch(/HANDLES_DB = 'testing-web'/);
    const main = readFileSync(join(here, '..', 'src', 'main.web.ts'), 'utf8');
    expect(main).toMatch(/idbKeyValue\(window\.indexedDB, HANDLES_DB\)/);
    for (const { name, text } of sources()) {
      expect(code(text), name).not.toMatch(/indexedDB\.open|tasks-web|rules-web/);
    }
  });

  it('keep nothing of an export in the browser: no localStorage, sessionStorage or cache', () => {
    for (const { name, text } of sources()) {
      expect(code(text), name).not.toMatch(/localStorage|sessionStorage|caches\./);
    }
  });

  it('do not take the hub: no session, no stream', () => {
    const main = readFileSync(join(here, '..', 'src', 'main.web.ts'), 'utf8');
    for (const text of [main, ...sources().map((s) => s.text)]) {
      expect(code(text)).not.toMatch(/HubSource|StreamSession|appkit-ui\/session|app\.svelte/);
    }
  });
});
