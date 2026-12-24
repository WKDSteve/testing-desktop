import { describe, expect, it } from 'vitest';
import { EXCERPT_MAX, INTENT_MAX_BYTES, scrubbed, taskIntent } from './intent';
import { findingsOf } from './model';
import example from './wkd-intent/tasks.new.json';

/** The finding of the golden example of appkit, as the page reads it from a `findings` document. */
function finding(change: Record<string, unknown> = {}) {
  const [f] = findingsOf({ findings: [{ ...example.finding, ...change }] });
  if (!f) throw new Error('the example is a finding');
  return f;
}

describe('an intent for a task from a finding', () => {
  it('is the document of the golden example of the schema', () => {
    const text = taskIntent(finding());
    expect(JSON.parse(text ?? '')).toEqual(example);
  });

  it('carries the finding as the engine wrote it, with fields the page does not show', () => {
    const doc = JSON.parse(taskIntent(finding({ later: { field: 1 } })) ?? '') as { finding: Record<string, unknown> };
    expect(doc.finding['area']).toBe('example.nvim');
    expect(doc.finding['sha']).toBe(example.finding.sha);
    expect(doc.finding['later']).toEqual({ field: 1 });
  });

  it.each(['private', 'unclassified', '', null, undefined, 7])('is not made for a finding of class %j', (cls) => {
    expect(taskIntent(finding({ class: cls }))).toBeNull();
  });

  it('is made for the two classes that may leave', () => {
    for (const cls of ['public', 'internal']) expect(taskIntent(finding({ class: cls }))).not.toBeNull();
  });

  it('is not made larger than a target takes, measured in bytes', () => {
    // 3 bytes each in UTF-8: fewer characters than the limit, more bytes (the excerpt is cut, another text is not)
    expect(taskIntent(finding({ repro: '€'.repeat(INTENT_MAX_BYTES / 3) }))).toBeNull();
    expect(taskIntent(finding({ repro: 'x'.repeat(4096) }))).not.toBeNull();
  });
});

// An invented excerpt: no name, folder or value of a real machine. The tokens are put together here, so that no
// file of the repository holds one whole.
const TOKEN = `ghp_${'a1B2'.repeat(9)}`;
const NOISY = [
  'E5108: C:\\Users\\erika\\AppData\\Local\\nvim-data\\lazy\\x.nvim\\lua\\x.lua:12: boom',
  'in /home/erika/repos/x.nvim/lua/x.lua and /Users/erika/x',
  'env: GITHUB_TOKEN=' + TOKEN + ' API_KEY: "s3cr3t value" DB_PASSWORD=hunter2hunter2 PLAIN=kept',
  'header Authorization: Bearer ' + 'abcDEF123456'.repeat(3),
  'a bare one: ' + TOKEN,
  'see https://github.com/example/x.nvim/actions/runs/1 and TESTS/x_spec.lua:12',
].join('\n');

describe('what is handed over of an excerpt', () => {
  it('holds no folder of a person', () => {
    const out = scrubbed(NOISY);
    expect(out).not.toContain('erika');
    expect(out).toContain('~\\AppData\\Local\\nvim-data\\lazy\\x.nvim\\lua\\x.lua:12: boom');
    expect(out).toContain('in ~/repos/x.nvim/lua/x.lua and ~/x');
  });

  it('holds no value of a variable that looks like a key or a token, and no token by its shape', () => {
    const out = scrubbed(NOISY);
    for (const secret of [TOKEN, 's3cr3t', 'hunter2', 'abcDEF123456']) expect(out).not.toContain(secret);
    expect(out).toContain('GITHUB_TOKEN=<redacted>');
    expect(out).toContain('API_KEY: <redacted>');
    expect(out).toContain('DB_PASSWORD=<redacted>');
    expect(out).toContain('Bearer <token>');
    expect(out).toContain('a bare one: <token>');
  });

  it('leaves the rest as it is: an ordinary value, a link, a place in the repository', () => {
    const out = scrubbed(NOISY);
    expect(out).toContain('PLAIN=kept');
    expect(out).toContain('https://github.com/example/x.nvim/actions/runs/1 and TESTS/x_spec.lua:12');
    expect(scrubbed('expected 3, got 2')).toBe('expected 3, got 2');
  });

  it('takes the name and password out of an address, and leaves an address without them alone', () => {
    // invented: no such host, name or word
    const word = ['hun', 'ter', '2'].join('');
    expect(scrubbed(`fatal: unable to access 'https://erika:${word}@git.example.test/a/b.git/': 403`)).toBe("fatal: unable to access 'https://<login>@git.example.test/a/b.git/': 403");
    expect(scrubbed(`remote ssh://deploy@host.example.test:22/x and postgres://app:${word}@db.example.test:5432/main`)).toBe('remote ssh://<login>@host.example.test:22/x and postgres://<login>@db.example.test:5432/main');
    expect(scrubbed(`HTTPS://x-access-token:${word}@example.test`)).not.toContain(word);
    // a password with an `@` in it: all of it goes, up to the last `@` before the path
    expect(scrubbed(`https://erika:hun@${word}@git.example.test/a@b`)).toBe('https://<login>@git.example.test/a@b');
    for (const plain of ['https://example.test/a@b/c', 'see https://example.test/path?to=me@example.test', 'mail erika@example.test about it', 'http://127.0.0.1:17615/#pair=00ff']) {
      expect(scrubbed(plain)).toBe(plain);
    }
  });

  it('is what the intent carries, in every text of the finding, and cut to its length', () => {
    const text = taskIntent(finding({ excerpt: NOISY, repro: 'TOKEN=' + TOKEN + ' testing . --file TESTS/x_spec.lua', title: 'fail: /home/erika/x' })) ?? '';
    for (const secret of ['erika', TOKEN, 'hunter2']) expect(text).not.toContain(secret);
    const long = JSON.parse(taskIntent(finding({ excerpt: 'é'.repeat(EXCERPT_MAX + 500) })) ?? '') as { finding: { excerpt: string } };
    expect(long.finding.excerpt).toBe(`${'é'.repeat(EXCERPT_MAX)}\n… (cut)`);
    const short = JSON.parse(taskIntent(finding({ excerpt: 'x'.repeat(EXCERPT_MAX) })) ?? '') as { finding: { excerpt: string } };
    expect(short.finding.excerpt).toBe('x'.repeat(EXCERPT_MAX));
  });
});
