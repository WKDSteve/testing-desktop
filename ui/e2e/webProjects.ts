// Which browsers the tests of the web variant run in on this machine.
//
// Chrome runs everything; Playwright's own Firefox and WebKit run the two specs whose behaviour differs by engine. A
// developer machine often has no Firefox or WebKit of the pinned Playwright version: every test of such a project then
// fails at launch ("Executable doesn't exist"), at the base of a checked commit as at the commit, so a local verdict
// says nothing about the commit. Such a project is left out locally and said in one line as n/a with its reason. On
// the CI (`CI` or `GITHUB_ACTIONS` set) nothing is left out: a missing browser is an error there. Chrome is never n/a.

/** A browser of Playwright's own that a project needs: its name and where its program would be. */
export interface OwnBrowser {
  name: 'firefox' | 'webkit';
  /** `browserType.executablePath()`: the path of the pinned build, whether it is installed or not. */
  executable: string;
}

/** What the choice needs of the machine. */
export interface Machine {
  env: Record<string, string | undefined>;
  exists: (path: string) => boolean;
}

/** The browsers that run and the ones left out, each with the line that says why. */
export interface Choice {
  run: OwnBrowser['name'][];
  skipped: { name: OwnBrowser['name']; line: string }[];
}

const set = (value: string | undefined): boolean => value !== undefined && value !== '' && value !== '0' && value !== 'false';

/** True on a CI: there no project is left out. */
export function onCi(env: Record<string, string | undefined>): boolean {
  return set(env['CI']) || set(env['GITHUB_ACTIONS']);
}

/**
 * The own browsers whose projects run here. Locally one that is not installed is left out with a line
 * `n/a  <name>: ...`; on a CI all of them run, installed or not, so a missing one fails its tests.
 */
export function chooseBrowsers(browsers: readonly OwnBrowser[], machine: Machine): Choice {
  const choice: Choice = { run: [], skipped: [] };
  const ci = onCi(machine.env);
  for (const browser of browsers) {
    if (ci || (browser.executable !== '' && machine.exists(browser.executable))) {
      choice.run.push(browser.name);
    } else {
      choice.skipped.push({
        name: browser.name,
        line: `n/a  ${browser.name}: Playwright's ${browser.name} is not installed here (${browser.executable || 'no path'}), its tests did not run. To run them: pnpm exec playwright install ${browser.name}`,
      });
    }
  }
  return choice;
}
