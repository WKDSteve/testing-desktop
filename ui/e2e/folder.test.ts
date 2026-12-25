import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { filesOf, putBack } from './folder';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'testing-desktop-folder-'));
  mkdirSync(join(dir, 'sub'));
  writeFileSync(join(dir, 'a.json'), '{"a":1}\n');
  writeFileSync(join(dir, 'b.json'), Buffer.from([0xff, 0x0d, 0x0a, 0x00]));
  writeFileSync(join(dir, 'sub', 'c.json'), 'c\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('the files of a folder put back after a test', () => {
  it('removes what came, writes what went or changed byte for byte, and names it', () => {
    const before = filesOf(dir);
    writeFileSync(join(dir, 'new.case.json'), '{}');
    writeFileSync(join(dir, 'a.json'), 'changed');
    rmSync(join(dir, 'b.json'));
    rmSync(join(dir, 'sub'), { recursive: true });
    expect(putBack(dir, before)).toEqual(['a.json', 'b.json', 'new.case.json', join('sub', 'c.json')]);
    expect(filesOf(dir)).toEqual(before);
    expect([...readFileSync(join(dir, 'b.json'))]).toEqual([0xff, 0x0d, 0x0a, 0x00]);
  });

  it('writes nothing in a folder that is as it was', () => {
    const before = filesOf(dir);
    const written = statSync(join(dir, 'a.json')).mtimeMs;
    expect(putBack(dir, before)).toEqual([]);
    expect(statSync(join(dir, 'a.json')).mtimeMs).toBe(written);
  });
});
