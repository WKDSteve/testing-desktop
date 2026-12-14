import { describe, expect, it } from 'vitest';
import fleetJson from '../../../crates/testing-hub/tests/fixtures/golden/fleet.json';
import repoJson from '../../../crates/testing-hub/tests/fixtures/golden/repo.json';
import type { Fleet, RepoDoc } from './contract';
import { overviewExport, repoExport, safeName } from './exportView';
import { rowsOf } from './model';

const fleet = fleetJson as unknown as Fleet;
const repo = repoJson as unknown as RepoDoc;

describe('the export of the overview', () => {
  it('takes the rows it shows, in its order, as CSV in the form of the history (CRLF, a header line)', () => {
    const rows = rowsOf(fleet);
    const doc = overviewExport(fleet, rows, 'csv');
    expect(doc.name).toBe('testing-overview.csv');
    expect(doc.type).toBe('text/csv;charset=utf-8');
    const lines = doc.text.split('\r\n');
    expect(lines[0]).toBe('repo,local,failed,ci_ubuntu,ci_windows,ci_macos,ci_run');
    expect(lines.slice(1, -1).map((l) => l.split(',')[0])).toEqual(rows.map((r) => r.name));
    expect(lines.at(-1)).toBe('');
    expect(doc.text).not.toMatch(/[^\r]\n/);
  });

  it('cuts to what the filter shows', () => {
    const one = rowsOf(fleet, { query: 'gamma' });
    expect(overviewExport(fleet, one, 'csv').text.split('\r\n')).toHaveLength(3);
    const json = JSON.parse(overviewExport(fleet, one, 'json').text) as { view: string; repos: { key: string }[] };
    expect(json.view).toBe('overview');
    // the rows as the engine wrote them, not the page's view of them
    expect(json.repos).toEqual(fleet.repos.filter((r) => r.name === 'gamma.nvim'));
  });

  it('keeps a cell from turning into a formula, as the history does', () => {
    const rows = rowsOf(fleet).map((r, i) => (i === 0 ? { ...r, name: '=HYPERLINK("x")' } : r));
    expect(overviewExport(fleet, rows, 'csv').text).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('the export of a repository', () => {
  it('lists its red cases as CSV, one line per case', () => {
    const doc = repoExport(repo, 'csv');
    expect(doc.name).toBe('beta.nvim-red-cases.csv');
    const lines = doc.text.split('\r\n');
    expect(lines[0]).toBe('file,line,status,describe,name,flaky,duration_ms,message,expected,actual');
    // a text of several lines stays one cell, quoted (its own line ends are LF, the lines of the table CRLF)
    expect(lines[1]).toBe(
      'TESTS/x_spec.lua,12,fail,parser,reads a file,false,4,<REPO>/lua/beta/parser.lua:40: cannot open <HOME>/secret-notes/beta.txt,"line one\nline two","line one\nline 2"',
    );
    expect(doc.text).toContain('TESTS/x_spec.lua,30,timeout,parser,times out,false,5000,the case ran longer than 5000 ms,,\r\n');
  });

  it('gives as JSON what the page holds of it: its row, the cases and their counts', () => {
    const doc = repoExport(repo, 'json');
    expect(doc.name).toBe('beta.nvim.json');
    expect(doc.text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(doc.text)).toEqual({
      repo: 'beta.nvim',
      generated_at: repo.generated_at,
      row: repo.repo,
      cases: repo.cases,
      cases_red: 2,
      cases_omitted: 0,
    });
  });

  it('names its file safely', () => {
    expect(safeName('a b/../c', 'x')).toBe('a_b_.._c');
    expect(safeName('', 'x')).toBe('x');
  });
});
