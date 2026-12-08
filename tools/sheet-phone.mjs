// The app "phone-fixture" of the test sheets (.testing.lua): the page of testing mobil (ui/dist-mobile) in a browser,
// outside its Tauri shell. The page runs only with the shell's `invoke` (ui/src/main.mobile.ts), so this server hands
// out the built page with one script put in before it: a stand-in for the shell (`__TAURI_INTERNALS__.invoke`), as
// ui/e2e-web/mobile.spec.ts fakes it. The sheet picks the state of the stand-in through localStorage (key
// `sheet-phone:state`, read on every call): nobody paired (the default), or paired over the tailnet with a UnifiedPush
// distributor, so the switch of the notices is there. Nothing reaches a hub: `link_fetch` and every other command are
// refused, as a phone without its hub would. Prints the address once it listens, ends when its stdin closes.
//   node tools/sheet-phone.mjs <port>
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';

const [port] = process.argv.slice(2);
if (!/^\d+$/.test(port ?? '')) {
  console.error('usage: node tools/sheet-phone.mjs <port>');
  process.exit(2);
}

const DIST = resolve('ui', 'dist-mobile');
const PAGE = resolve(DIST, 'index.mobile.html');
if (!existsSync(PAGE)) {
  console.error(`${DIST} is not built: run "pnpm --dir ui mobile:build" first`);
  process.exit(2);
}

// The stand-in of the shell. A plain script (not a module), so it runs before the module of the page.
const SHELL = `(() => {
  const KEY = 'sheet-phone:state';
  const NOBODY = { paired: false, way: null, hub: null, name: null, confirm: false, vault: false };
  const read = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? 'null') ?? {};
    } catch {
      return {};
    }
  };
  window.__TAURI_INTERNALS__ = {
    invoke(cmd) {
      const kept = read();
      const state = { ...NOBODY, ...(kept.state ?? {}) };
      const push = { distributor: false, notices: false, subscribed: false, ...(kept.push ?? {}) };
      switch (cmd) {
        case 'phone_state':
          return Promise.resolve(state);
        case 'push_status':
          return Promise.resolve(push);
        case 'push_on':
        case 'push_off': {
          const next = { ...push, subscribed: cmd === 'push_on' };
          localStorage.setItem(KEY, JSON.stringify({ ...kept, push: next }));
          return Promise.resolve(next);
        }
        default:
          return Promise.reject({ kind: 'failed' });
      }
    },
  };
})();
`;

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = createServer((req, res) => {
  const name = (req.url ?? '/').split('?')[0].replace(/^\/+/, '');
  if (name === '' || name === 'index.mobile.html') {
    // the page, with the stand-in before its first script
    const html = readFileSync(PAGE, 'utf8');
    const at = html.indexOf('<script');
    const page = at < 0 ? html : `${html.slice(0, at)}<script src="/sheet-shell.js"></script>\n    ${html.slice(at)}`;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page);
    return;
  }
  if (name === 'sheet-shell.js') {
    res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-store' }).end(SHELL);
    return;
  }
  const file = resolve(DIST, name);
  if (!file.startsWith(DIST + sep) || !existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});

server.listen(Number(port), '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`));
process.stdin.on('end', () => {
  server.close();
  process.exit(0);
});
process.stdin.resume();
