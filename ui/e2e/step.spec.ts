import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixture';
import { isMachineFault } from './fixture';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { origin } from './hub';
import { ENGINE, ENGINE_TEST_TIMEOUT } from './patience';
import { chooseView } from './menu';

// A test sheet step by step, against the real hub and the real engine (e2e/hub.ts): the sheet of alpha.nvim runs in a
// child editor nobody sees, the page shows its steps, runs them on request and shows what each left. The page asks
// nothing of anywhere but the hub, breaks no policy and writes no error to the console.

test.use({ locale: 'en-US' });

// Its waits for the real engine have the patience of e2e/patience.ts.
test.describe.configure({ timeout: ENGINE_TEST_TIMEOUT });

const state = (): { config: string; token: string; root: string } =>
  JSON.parse(readFileSync(STATE, 'utf8')) as { config: string; token: string; root: string };

async function watch(page: Page): Promise<{ errors: string[]; foreign: string[] }> {
  const errors: string[] = [];
  const foreign: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (new URL(r.url()).origin !== origin()) foreign.push(r.url());
  });
  await watchViolations(page);
  return { errors, foreign };
}

async function openRepository(page: Page): Promise<void> {
  await page.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), state().token);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  await page.getByRole('button', { name: 'alpha.nvim' }).click();
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible();
}

test('a sheet of a repository runs step by step from the page, and its steps show what they left', async ({ page }) => {
  const seen = await watch(page);
  await openRepository(page);
  // The sheets of the repository, by name; the one of the tests is there.
  await expect(page.getByRole('heading', { name: 'Test sheets' })).toBeVisible(ENGINE);
  await page.getByRole('button', { name: 'Step through smoke' }).click();

  // The run: the page shows the sheet and waits before its first step.
  await expect(page.getByRole('heading', { name: /alpha smoke/ })).toBeVisible(ENGINE);
  await expect(page.getByRole('main').getByRole('status')).toContainText('paused before step 1', ENGINE);
  const steps = page.getByRole('list', { name: 'Steps' }).getByRole('listitem');
  await expect(steps).toHaveCount(2);
  await expect(steps.nth(0)).toContainText('set the value');
  await expect(steps.nth(1)).toContainText('the value holds');

  // An explanation by an AI is an offer, closed until a person opens it; nothing was asked or built before that.
  const explain = page.locator('details.explain');
  await expect(explain).not.toHaveAttribute('open', '');
  await expect(page.getByText(/^Request about step/)).toHaveCount(0);
  await explain.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(explain).toHaveAttribute('open', '');
  // The result of a step that has not run cannot be asked for.
  await expect(page.getByRole('button', { name: 'What does its result mean?' })).toBeDisabled();
  await page.getByRole('button', { name: 'What does this step do?' }).click();
  // testing.nvim built the request (the real engine): the page shows all of it and where it goes: nowhere from here.
  await expect(page.getByRole('heading', { name: 'Request about step 1: What does this step do?' })).toBeVisible(ENGINE);
  await expect(page.getByText('Goes to: nowhere from this page.')).toBeVisible();
  const request = page.getByLabel('The whole request, instruction and question');
  await expect(request).toContainText('You explain one step of a test sheet of testing.nvim');
  await expect(request).toContainText('Sheet alpha.smoke: alpha smoke (engine rpc)');
  await expect(request).toContainText('> 1. lua vim.g.alpha_smoke = 1  -- set the value');
  await expect(request).toContainText('It has not run yet.');
  await expect(request).toContainText('Question: What does this step do?');
  // No folder of this machine is in it.
  expect(await request.textContent()).not.toContain(state().root);
  await explain.getByRole('button', { name: 'Copy' }).click();
  await expect(explain.getByText('Copied.')).toBeVisible();
  // The run did not move.
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('paused before step 1');
  await expectAccessible(page, 'the request for an AI');

  // One step: it passes, and the tile shows the screen of the child editor as text.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('paused before step 2', ENGINE);
  await expect(steps.nth(0)).toContainText('pass');
  await expect(page.getByRole('heading', { name: 'Step 1, lua' })).toBeVisible();
  await expect(page.getByText('Screen', { exact: true })).toBeVisible();
  // Now that step 1 ran, its result can be asked about: the request says what it did.
  await expect(explain).toHaveAttribute('open', '');
  await page.getByRole('button', { name: 'What does its result mean?' }).click();
  await expect(page.getByRole('heading', { name: 'Request about step 1: What does its result mean?' })).toBeVisible(ENGINE);
  await expect(page.getByLabel('The whole request, instruction and question')).toContainText('It ran: pass in');

  // A note: too long in bytes is said, not sent; it belongs to the step the run stands before, and its tile shows it.
  const field = page.getByLabel('Note on the step where the run stands');
  // N goes to the field with Shift only: an N without it (Caps Lock on) does nothing
  await page.getByRole('heading', { name: /alpha smoke/ }).click();
  await page.keyboard.press('N');
  await expect(field).not.toBeFocused();
  await page.keyboard.press('Shift+N');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');
  await field.fill('€'.repeat(334));
  await expect(page.getByText('A note is at most 1000 bytes.')).toBeVisible();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  // The button is not locked for it: pressing it sends nothing, and the cursor goes back to the field.
  await page.getByRole('heading', { name: /alpha smoke/ }).click();
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(field).toBeFocused();
  await expect(page.getByText('A note is at most 1000 bytes.')).toBeVisible();
  // An empty note is a problem only once the person tried to send it.
  await field.fill('');
  await expect(page.getByText('Type a note first.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(page.getByText('Type a note first.')).toBeVisible();
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await field.fill('  the value looks right ');
  await page.getByRole('button', { name: 'Add note', exact: true }).click();
  await expect(page.getByText('Note: the value looks right')).toBeVisible(ENGINE);
  await expect(page.getByRole('heading', { name: 'Step 2, expect' })).toBeVisible();
  await expect(page.getByLabel('Note on the step where the run stands')).toHaveValue('');

  // On to the end by keyboard, from the one stop of the toolbar: green, and the run counts. The button that was pressed
  // is off now and keeps the focus.
  const bar = page.getByRole('toolbar');
  await expect(bar.locator('button:not([tabindex="-1"])')).toHaveCount(1);
  await bar.getByRole('button', { name: 'Next', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(bar.getByRole('button', { name: 'Continue', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main').getByRole('status')).toContainText('finished: pass', ENGINE);
  await expect(bar.getByRole('button', { name: 'Continue', exact: true })).toBeFocused();
  await expect(steps.nth(1)).toContainText('pass');
  await expect(page.getByText('This run counts as a verdict.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();

  // Back to the repository, and the run is still there to look at through the menu.
  await page.getByRole('button', { name: /Back to the repository/ }).click();
  await expect(page.getByRole('heading', { name: 'alpha.nvim' })).toBeVisible();
  await chooseView(page, 'Step by step');
  await expect(page.getByRole('heading', { name: /alpha smoke/ })).toBeVisible();
  await expect(page.getByRole('main').getByRole('status')).toContainText('finished: pass');

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
  await expectAccessible(page, 'stepped run');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'stepped run (dark)');
});

// A picture of 4 x 3 pixels in one colour (18, 52, 86): what the hub hands out for a step that left one.
const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGMQMgmDIwacHACLjwdRgfEbewAAAABJRU5ErkJggg==';

test('the tile of a step that left a picture shows it, and says so when it cannot be read', async ({ page }) => {
  // The sheet of the fixture runs in the rpc engine, which leaves a screen and no picture: the answer of the hub about
  // the run is given a picture for step 1, and the route of the picture a file. The rest is the real hub and engine.
  const seen = await watch(page);
  const asked: { query: string; authorization: string | undefined }[] = [];
  let missing = false;
  await page.route(
    (url) => url.pathname.endsWith('/sheet-step'),
    async (route) => {
      const response = await route.fetch();
      const doc = (await response.json()) as { events?: { event?: string; n?: number; image?: boolean }[] };
      for (const event of doc.events ?? []) if (event.event === 'step-after' && event.n === 1) event.image = true;
      await route.fulfill({ response, json: doc });
    },
  );
  await page.route(
    (url) => url.pathname.endsWith('/sheet-step/image'),
    async (route) => {
      const request = route.request();
      asked.push({ query: new URL(request.url()).search, authorization: request.headers()['authorization'] });
      if (missing) {
        return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'not_found', message: 'this step left no picture' } }) });
      }
      await route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(PICTURE, 'base64') });
    },
  );
  await openRepository(page);
  await page.getByRole('button', { name: 'Step through smoke' }).click();
  await expect(page.getByRole('main').getByRole('status')).toContainText('paused before step 1', ENGINE);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('paused before step 2', ENGINE);
  // The stream named no picture: the tile of step 1 has its screen alone, and nothing was asked for.
  await expect(page.getByRole('heading', { name: 'Step 1, lua' })).toBeVisible();
  const picture = page.getByRole('img', { name: 'Picture of the target after this step' });
  await expect(picture).toHaveCount(0);
  expect(asked).toEqual([]);

  // The page opened again stands at the same run (its address) and reads it from the hub: step 1 left a picture, and
  // its tile draws it.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Step 1, lua' })).toBeVisible(ENGINE);
  await expect(picture).toBeVisible();
  const canvas = picture.locator('canvas');
  await expect.poll(() => canvas.evaluate((c: HTMLCanvasElement) => c.width)).toBe(4);
  const drawn = await canvas.evaluate((c: HTMLCanvasElement) => ({
    height: c.height,
    pixels: [0, 3].flatMap((x) => Array.from(c.getContext('2d')?.getImageData(x, 2, 1, 1).data ?? [])),
  }));
  expect(drawn).toEqual({ height: 3, pixels: [18, 52, 86, 255, 18, 52, 86, 255] });
  // Asked of the hub with the session: the step, its size and that it is the picture of the target; no file name.
  expect(asked.length).toBeGreaterThan(0);
  for (const one of asked) {
    expect(one.query).toMatch(/^\?size=\d+x\d+&n=1&kind=image$/);
    expect(one.authorization).toBe(`Bearer ${state().token}`);
  }
  await expect(page.getByText(/The picture could not be read/)).toHaveCount(0);
  await expectAccessible(page, 'a tile with a picture');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'a tile with a picture (dark)');
  await page.emulateMedia({ colorScheme: 'light' });

  // A picture the hub does not have is said in the tile, in the words of the hub.
  missing = true;
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Step 1, lua' })).toBeVisible(ENGINE);
  await expect(page.getByText('The picture could not be read: not_found: this step left no picture')).toBeVisible();
  await expectAccessible(page, 'a tile whose picture could not be read');

  // The run goes on to its end. The line about the picture is a status too, while its tile stays open.
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'finished: pass' })).toBeVisible(ENGINE);

  // The 404 for the picture is the one error the console may name.
  expect(seen.errors.filter((line) => !isMachineFault(line) && !/404/.test(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a hub that is set up to send says where the request goes, sends on the click only and shows the answer', async ({ page }) => {
  // The hub of the tests is not set up to send (the test above reads that line), and no test asks an AI: the routes of
  // sending are answered here. What the hub does behind them is tested in its crate, against an entry that stands in
  // for the one of ai.nvim. The run, the request and its text are the real hub and the real engine.
  const seen = await watch(page);
  const sent: unknown[] = [];
  let refuse = true;
  // the first send is held until the test lets it go: the page is seen while it waits
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname.endsWith('/sheet-step/explain-target'),
    (route) => route.fulfill({ json: { configured: true, data_class: 'internal', provider: 'ollama', model: null } }),
  );
  await page.route(
    (url) => url.pathname.endsWith('/sheet-step/explain-send'),
    async (route) => {
      sent.push(route.request().postDataJSON());
      if (refuse) {
        refuse = false;
        await held;
        await route.fulfill({ status: 422, json: { error: { code: 'refused', kind: 'policy', message: 'data of the class internal may not go to ollama' } } });
        return;
      }
      await route.fulfill({ json: { target: { provider: 'ollama', model: 'qwen3' }, text: 'It sets the value the next step reads.' } });
    },
  );
  await openRepository(page);
  await page.getByRole('button', { name: 'Step through smoke' }).click();
  await expect(page.getByRole('main').getByRole('status')).toContainText('paused before step 1', ENGINE);

  const explain = page.locator('details.explain');
  await explain.locator('summary').click();
  await page.getByRole('button', { name: 'What does this step do?' }).click();
  await expect(page.getByRole('heading', { name: 'Request about step 1: What does this step do?' })).toBeVisible(ENGINE);
  // Where it would go, before anything goes: the provider, the model and the class, as the hub names them.
  await expect(explain).toContainText('Goes to: ollama, model the default of the provider, as data of the class “internal”.');
  await expect(explain).toContainText('Nothing is sent before you press Send.');
  expect(sent).toEqual([]);
  await expectAccessible(page, 'the request with a target');

  // A refusal is said with its reason, and the request stays to be copied.
  const send = explain.getByRole('button', { name: 'Send to ollama' });
  await send.click();
  // While the answer is on its way the page says so, and the request can be ended. The button for that leaves with
  // the send: the focus it had goes to the button beside it, not to nowhere.
  await expect(explain.getByText('Waiting for the answer…')).toBeVisible();
  await expect(send).toHaveAttribute('aria-disabled', 'true');
  const cancel = explain.getByRole('button', { name: 'Cancel', exact: true });
  await cancel.focus();
  await expect(cancel).toBeFocused();
  release();
  await expect(cancel).toHaveCount(0);
  await expect(send).toBeFocused();
  await expect(explain.getByRole('alert')).toContainText('No answer: data of the class internal may not go to ollama');
  await expect(page.getByLabel('The whole request, instruction and question')).toContainText('Question: What does this step do?');

  // The second click is answered: the page sent the step and the kind and no text, and shows the answer as a text.
  await send.click();
  await expect(explain.getByRole('heading', { name: 'Answer of ollama' })).toBeVisible();
  await expect(page.getByLabel('Answer of ollama')).toContainText('It sets the value the next step reads.');
  await expect(explain.getByText('The text of an AI: it can be wrong.')).toBeVisible();
  await expect(explain.getByRole('alert')).toHaveCount(0);
  await expect(explain.getByText('The answer is there.')).toBeVisible();
  // the request is named by its run and its line of the stream
  const named = { session: expect.any(Number), seq: expect.any(Number), n: 1, kind: 'what' };
  expect(sent).toEqual([named, named]);
  await expectAccessible(page, 'the answer of an AI');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectAccessible(page, 'the answer of an AI (dark)');
  await page.emulateMedia({ colorScheme: 'light' });

  // Another question drops the answer: it belonged to the request before.
  await page.getByRole('button', { name: 'What should I watch out for?' }).click();
  await expect(page.getByRole('heading', { name: /^Request about step 1: What should I watch/ })).toBeVisible(ENGINE);
  await expect(explain.getByRole('heading', { name: 'Answer of ollama' })).toHaveCount(0);
  // The run did not move, and ends as any other.
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('paused before step 1');
  await page.getByRole('button', { name: 'Abort', exact: true }).click();
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('finished: aborted', ENGINE);

  expect(seen.errors.filter((line) => !isMachineFault(line) && !/422/.test(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a run can be aborted, and a sheet the engine does not know is refused with its reason', async ({ page }) => {
  const seen = await watch(page);
  await openRepository(page);
  await page.getByRole('button', { name: 'Step through smoke' }).click();
  await expect(page.getByRole('main').getByRole('status')).toContainText('paused before step 1', ENGINE);
  await page.getByRole('button', { name: 'Abort', exact: true }).click();
  await expect(page.getByRole('main').getByRole('status')).toContainText('finished: aborted', ENGINE);
  await expect(page.getByText('does not count as a verdict')).toBeVisible();
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a stop takes one command: a second window that is behind sends nothing on, says so and shows where the run stands', async ({ page, context }) => {
  const seen = await watch(page);
  await openRepository(page);
  await page.getByRole('button', { name: 'Step through smoke' }).click();
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('paused before step 1', ENGINE);

  // A second window on the same run, without the stream: it knows only what it read when it opened, as a window
  // does whose line has not come yet.
  const second = await context.newPage();
  await second.route('**/api/testing/events', (route) => route.abort());
  await second.addInitScript((t) => sessionStorage.setItem('testing-desktop.session', t), state().token);
  await second.goto('/');
  await expect(second.getByRole('heading', { name: 'Repositories' })).toBeVisible();
  await chooseView(second, 'Step by step');
  await expect(second.getByRole('main').getByRole('status').first()).toContainText('paused before step 1', ENGINE);

  // The first window goes one step on; the run waits before step 2.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('paused before step 2', ENGINE);

  // The second window still shows the stop before step 1 and says Next for it. The engine queues what it reads:
  // passed on, this Next would run step 2, which nobody asked for. The hub refuses it; the window says what
  // happened and shows the stop of now.
  await expect(second.getByRole('main').getByRole('status').first()).toContainText('paused before step 1');
  await second.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(second.getByText('Another window was faster')).toBeVisible(ENGINE);
  await expect(second.getByRole('main').getByRole('status').first()).toContainText('paused before step 2');
  await expectAccessible(second, 'a command another window gave first');
  // Step 2 did not run: both windows wait before it, and it has no result.
  const steps = page.getByRole('list', { name: 'Steps' }).getByRole('listitem');
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('paused before step 2');
  await expect(steps.nth(0)).toContainText('pass');
  await expect(steps.nth(1)).not.toContainText('pass');

  // From the stop it shows now the second window sends the run on, and the line is gone.
  await second.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('finished: pass', ENGINE);
  await expect(second.getByText('Another window was faster')).toHaveCount(0);
  await second.close();
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('until the hub answers the start, the view says which sheet starts; a refused start says why in the same line', async ({ page }) => {
  const seen = await watch(page);
  // the hub answers a start with the first event of the run, seconds later for a browser sheet: held here until the
  // page was looked at, then answered as the hub refuses a start (422)
  let release = (): void => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/testing/sheet-step/start', async (route) => {
    await held;
    await route.fulfill({ status: 422, json: { error: { code: 'refused', message: 'the engine refused the sheet' } } });
  });
  await openRepository(page);
  await page.getByRole('button', { name: 'Step through smoke' }).click();
  await expect(page.getByRole('heading', { name: 'smoke' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('status').first()).toHaveText('smoke starts …');
  await expect(page.getByText('No run yet')).toHaveCount(0);
  await expectAccessible(page, 'a sheet that starts');
  release();
  await expect(page.getByRole('main').getByRole('status').first()).toContainText('the engine refused the sheet');
  await expect(page.getByText('smoke starts …')).toHaveCount(0);
  expect(seen.errors.filter((e) => !e.includes('422'))).toEqual([]);
  expect(seen.foreign).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`a step whose status the page does not know reads as unknown, never as passed or skipped (${scheme})`, async ({ page }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    const seen = await watch(page);
    // A status of a newer testing.nvim cannot come from the pinned engine, so the answer of the start is stood in:
    // a run that ended, whose second step carries a word this page does not know.
    const SCHEMA = 'testing-sheet-session/1';
    const ev = (event: string, fields: Record<string, unknown>) => ({ schema: SCHEMA, event, ...fields });
    await page.route('**/api/testing/sheet-step/start', async (route) => {
      const body = JSON.parse(route.request().postData() ?? '{}') as { key?: string };
      await route.fulfill({
        json: {
          schema: 1,
          kind: 'hub.sheet_step',
          available: true,
          session: 99,
          seq: 5,
          running: false,
          key: body.key ?? null,
          sheet: 'smoke',
          events: [
            ev('start', {
              id: 'alpha.smoke',
              title: 'alpha smoke',
              engine: 'rpc',
              sizes: [{ rows: 24, cols: 80 }],
              steps: [
                { n: 1, action: 'lua', value: 'vim.g.alpha_smoke = 1', note: 'set the value' },
                { n: 2, action: 'expect', value: 'vim.g.alpha_smoke == 1', note: 'the value holds' },
              ],
              headed: false,
              delay_ms: 0,
              breaks: [],
            }),
            ev('size', { size: '80x24', state: 'open' }),
            ev('step-after', { size: '80x24', n: 1, status: 'pass', ms: 3 }),
            ev('step-after', { size: '80x24', n: 2, status: 'flaky', ms: 4, reason: 'passed on the second try' }),
            ev('end', { status: 'pass', ok: true, verdict: true, failures: [], snapshots: [], ms: 9 }),
          ],
        },
      });
    });
    await openRepository(page);
    await page.getByRole('button', { name: 'Step through smoke' }).click();
    await expect(page.getByRole('heading', { name: /alpha smoke/ })).toBeVisible();
    const steps = page.getByRole('list', { name: 'Steps' }).getByRole('listitem');
    await expect(steps.nth(0)).toContainText('pass');
    await expect(steps.nth(1)).toContainText('unknown status (a newer testing.nvim)');
    await expect(steps.nth(1)).not.toContainText('pass');
    await expect(steps.nth(1)).not.toContainText('skipped');
    await steps.nth(1).getByRole('button', { name: /the value holds/ }).click();
    await expect(page.getByRole('heading', { name: 'Step 2, expect' })).toBeVisible();
    await expect(page.getByText('passed on the second try')).toBeVisible();
    await expectAccessible(page, `a step of an unknown status (${scheme})`);
    await testInfo.attach(`unknown-${scheme}`, { body: await page.screenshot(), contentType: 'image/png' });
    expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
    expect(seen.foreign).toEqual([]);
    expect(await violations(page)).toEqual([]);
  });
}

test('the question of a sheet is a popover that stays until it is answered, and the keys of the run do not reach it', async ({ page }) => {
  const seen = await watch(page);
  await openRepository(page);
  await page.getByRole('button', { name: 'Step through ask' }).click();
  // The only step of the sheet is the question: the run stops at it as soon as it opens
  const question = page.getByRole('dialog', { name: 'Question of the sheet' });
  await expect(question).toBeVisible(ENGINE);
  await expect(question).toContainText('Does the value look right?');
  // The popover is open in the top layer, and the focus is in its answer field
  await expect(question).toHaveAttribute('popover', 'manual');
  expect(await question.evaluate((el) => el.matches(':popover-open'))).toBe(true);
  await expect(question.getByLabel('Note (optional)')).toBeFocused();

  // No click beside it and no Escape closes it while the run waits for the answer
  await page.mouse.click(2, 2);
  await page.keyboard.press('Escape');
  await expect(question).toBeVisible();
  expect(await question.evaluate((el) => el.matches(':popover-open'))).toBe(true);

  // The keys of the run (n, c, u, b, a, y) are not taken while the focus is in the question
  await question.getByRole('button', { name: 'Yes' }).focus();
  await page.keyboard.press('a');
  await expect(question).toBeVisible();
  await expect(page.getByRole('main').getByRole('status')).toContainText('asks: Does the value look right?');

  // The focus is visible on its buttons
  expect(await question.getByRole('button', { name: 'Yes' }).evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe('none');
  await expectAccessible(page, 'the question of a sheet');

  // The answer closes it and gives the focus back
  await question.getByRole('button', { name: 'Yes' }).click();
  await expect(question).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('status')).toContainText('finished', ENGINE);

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.foreign).toEqual([]);
});
