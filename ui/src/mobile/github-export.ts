// The export of `testing export` out of a repository on GitHub, without a computer: the page fetches it from
// api.github.com with the token the shell keeps (appkit-web/github) and holds a copy in the app's own storage
// (appkit-web/working-copy). Read only: nothing is ever written to GitHub. Only the files of an export come in; what
// else lies in the repository is neither fetched nor kept.

import type { DirHandleLike, WritableDirHandle } from 'appkit-web/folder';
import { github, type GitHubClient } from 'appkit-web/github';
import { workingCopy, type CopyInfo, type WorkingCopy } from 'appkit-web/working-copy';
import { readExport } from '../web/folder-source';
import type { Shell } from './shell';

/** The files the page reads of an export: at the top of the repository, or in its folder `export`. */
const EXPORT_FILE = /^(?:export\/)?(?:testing-export\.json|fleet\.json|repos\/[A-Za-z0-9_.-]{1,140}\.json)$/;
/** The folder of the copy in the storage of the app, and the one in it with the files (appkit-web/working-copy). */
const COPY_DIR = 'github-export';
const FILES_DIR = 'files';

export const keepsFile = (path: string): boolean => EXPORT_FILE.test(path);

/** The repository was loaded and holds no export this page can read; the copy is gone again. */
export class NoExport extends Error {}

/** What of the shell the copy needs: where the token rests. */
export type TokenShell = Pick<Shell, 'githubToken' | 'githubTokenSave' | 'githubTokenForget'>;

export interface Parts {
  root?: () => Promise<WritableDirHandle>;
  client?: (token: string, signal?: AbortSignal) => GitHubClient;
}

const storage = async (): Promise<WritableDirHandle> =>
  (await navigator.storage.getDirectory()) as unknown as WritableDirHandle;

export class GithubExport {
  private readonly rootOf: () => Promise<WritableDirHandle>;
  private readonly clientOf: (token: string, signal?: AbortSignal) => GitHubClient;
  private made: Promise<{ dir: WritableDirHandle; copy: WorkingCopy }> | null = null;

  constructor(
    private readonly shell: TokenShell,
    parts: Parts = {},
  ) {
    this.rootOf = parts.root ?? storage;
    this.clientOf = parts.client ?? ((token, signal) => github(signal ? { token, signal } : { token }));
  }

  private own(): Promise<{ dir: WritableDirHandle; copy: WorkingCopy }> {
    this.made ??= (async () => {
      const dir = await (await this.rootOf()).getDirectoryHandle(COPY_DIR, { create: true });
      return { dir, copy: workingCopy({ root: dir, keep: keepsFile }) };
    })();
    // a storage that could not be opened is asked again the next time
    this.made.catch(() => (this.made = null));
    return this.made;
  }

  /** What is loaded; `null`: nothing. */
  async info(): Promise<CopyInfo | null> {
    return (await this.own()).copy.info();
  }

  /** The folder of the loaded files, as the page reads an export. */
  async folder(): Promise<DirHandleLike> {
    return (await this.own()).dir.getDirectoryHandle(FILES_DIR);
  }

  /** A client for the kept token; `null` without one. */
  async client(signal?: AbortSignal): Promise<GitHubClient | null> {
    const token = await this.shell.githubToken();
    return token === null ? null : this.clientOf(token, signal);
  }

  private async signedIn(): Promise<GitHubClient> {
    const client = await this.client();
    if (client === null) throw Object.assign(new Error('no token'), { kind: 'unauthorized' });
    return client;
  }

  /** Who the kept token is; `null` without one, or with one GitHub does not take any more. */
  async viewer(): Promise<{ login: string; expiresAt: number | null } | null> {
    const client = await this.client();
    if (client === null) return null;
    try {
      return await client.viewer();
    } catch (error) {
      if ((error as { kind?: unknown }).kind === 'unauthorized') return null;
      throw error;
    }
  }

  /** Keep a token GitHub takes: one it refuses does not replace the one that is there. */
  async saveToken(token: string): Promise<{ login: string; expiresAt: number | null }> {
    const viewer = await this.clientOf(token).viewer();
    await this.shell.githubTokenSave(token);
    return viewer;
  }

  /** Load a branch. One without an export leaves nothing on the phone. */
  async load(repo: string, branch: string): Promise<void> {
    const client = await this.signedIn();
    const { copy } = await this.own();
    await copy.loadFromGitHub(client, repo, branch);
    try {
      await readExport(await this.folder());
    } catch {
      await copy.forget();
      throw new NoExport();
    }
  }

  /** Get what changed on GitHub. The phone changes nothing, so where both differ (a pull cut short) GitHub is right. */
  async pull(): Promise<{ taken: string[]; conflicts: string[] }> {
    const client = await this.signedIn();
    const { copy } = await this.own();
    const { taken, conflicts } = await copy.pull(client);
    for (const path of conflicts) await copy.resolve(path, 'theirs');
    return { taken: [...taken, ...conflicts], conflicts: [] };
  }

  /** Delete the copy and the token from the phone. Both are tried; the first failure is thrown. */
  async forget(): Promise<void> {
    const results = await Promise.allSettled([this.shell.githubTokenForget(), this.own().then(({ copy }) => copy.forget())]);
    for (const r of results) if (r.status === 'rejected') throw r.reason;
  }
}
