// What the browser test of the same feature (e2e-web/mobile-github.spec.ts) does not reach: the rule of which files come
// in, a token GitHub refuses, and a goodbye of which one half fails.

import type { WritableDirHandle } from 'appkit-web/folder';
import type { GitHubClient } from 'appkit-web/github';
import { describe, expect, it } from 'vitest';
import conf from '../../../mobile/tauri.conf.json';
import { GithubExport, keepsFile, type TokenShell } from './github-export';

function keeper(first: string | null): TokenShell & { token: string | null } {
  return {
    token: first,
    async githubToken() {
      return this.token;
    },
    async githubTokenSave(token) {
      this.token = token;
    },
    async githubTokenForget() {
      this.token = null;
    },
  };
}
const refusing = (kind: string) => () =>
  ({ viewer: () => Promise.reject(Object.assign(new Error(kind), { kind })) }) as unknown as GitHubClient;

describe('an export from GitHub', () => {
  it('takes the files of an export in, at the top or in the folder export, and nothing else', () => {
    for (const path of ['testing-export.json', 'fleet.json', 'repos/lib.nvim-0123.json', 'export/fleet.json', 'export/repos/a.json']) {
      expect(keepsFile(path), path).toBe(true);
    }
    for (const path of ['README.md', 'findings/0123456789abcdef.json', 'links.json', 'repos/a/b.json', 'repos/a.json.exe', 'other/fleet.json', 'x/export/fleet.json', 'repos/a b.json', '']) {
      expect(keepsFile(path), path).toBe(false);
    }
  });

  it('does not put a token GitHub refuses in the place of the one that is kept', async () => {
    const shell = keeper('old');
    await expect(new GithubExport(shell, { client: refusing('unauthorized') }).saveToken('new')).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(shell.token).toBe('old');
  });

  it('counts a token that ran out as none, and a phone without a network not', async () => {
    expect(await new GithubExport(keeper('old'), { client: refusing('unauthorized') }).viewer()).toBeNull();
    await expect(new GithubExport(keeper('old'), { client: refusing('unreachable') }).viewer()).rejects.toMatchObject({ kind: 'unreachable' });
  });

  it('forgets the token also when the copy cannot be deleted, and says that it could not', async () => {
    const shell = keeper('old');
    const root = (): Promise<WritableDirHandle> => Promise.reject(new Error('no storage'));
    await expect(new GithubExport(shell, { root }).forget()).rejects.toThrow('no storage');
    expect(shell.token).toBeNull();
  });
});

describe('the policy of the page on the phone', () => {
  it('reaches the shell and api.github.com, and no other address', () => {
    expect(conf.app.security.csp['connect-src']).toBe('ipc: http://ipc.localhost https://api.github.com');
  });
});
