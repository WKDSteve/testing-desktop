// The export of the view shown (the submenu Export of the tab View): the overview or a repository's page as CSV or JSON,
// in the form of the history's download (`csvText`, `jsonText` of model.ts: CRLF, every cell through `csvCell`, JSON
// indented by two). Only what the page holds already, nothing worked out here: the overview's rows as the engine wrote
// them, the red cases of a repository as its document lists them. A chunk of its own, loaded when the tab opens.

import type { Fleet, RepoDoc } from './contract';
import { csvText, jsonText, redCases, SYSTEMS, type View } from './model';

export type ExportFormat = 'csv' | 'json';

/** A text to save or copy, with the name of its file and its media type. */
export interface ExportDoc {
  name: string;
  type: string;
  text: string;
}

const TYPES: Record<ExportFormat, string> = { csv: 'text/csv;charset=utf-8', json: 'application/json' };

/** A file name from a repository's name: what is not safe in a file name replaced (as the history's download). */
export function safeName(name: string, fallback: string): string {
  return name.replace(/[^A-Za-z0-9._-]+/g, '_') || fallback;
}

/**
 * The overview: the rows it shows (filter and search applied, in its order). CSV one line per repository with the
 * local verdict, its failed cases and the state of the CI per system and of the run; JSON the rows of the fleet as the
 * engine wrote them.
 */
export function overviewExport(fleet: Fleet, rows: readonly View[], format: ExportFormat): ExportDoc {
  const name = `testing-overview.${format}`;
  if (format === 'json') {
    const byKey = new Map(fleet.repos.map((r) => [r.key, r]));
    const repos = rows.map((v) => byKey.get(v.key)).filter((r) => r !== undefined);
    return { name, type: TYPES.json, text: jsonText({ view: 'overview', generated_at: fleet.generated_at, repos }) };
  }
  const head = ['repo', 'local', 'failed', ...SYSTEMS.map((s) => `ci_${s}`), 'ci_run'];
  const lines = rows.map((v) => [
    v.name,
    v.local?.verdict ?? null,
    v.local ? v.local.failed : null,
    ...SYSTEMS.map((s) => v.ci[s].state),
    v.run?.state ?? null,
  ]);
  return { name, type: TYPES.csv, text: csvText(head, lines) };
}

/**
 * A repository's page: its red cases as the page lists them. CSV one line per case; JSON the repository's row, the
 * cases and the counts of its document.
 */
export function repoExport(doc: RepoDoc, format: ExportFormat): ExportDoc {
  const base = safeName(doc.repo.name, 'repository');
  const cases = redCases(doc.cases);
  if (format === 'json') {
    const text = jsonText({ repo: doc.repo.name, generated_at: doc.generated_at, row: doc.repo, cases, cases_red: doc.cases_red, cases_omitted: doc.cases_omitted });
    return { name: `${base}.json`, type: TYPES.json, text };
  }
  const head = ['file', 'line', 'status', 'describe', 'name', 'flaky', 'duration_ms', 'message', 'expected', 'actual'];
  const lines = cases.map((c) => [c.file, c.line, c.status, c.describe.join(' > '), c.name, c.flaky, c.duration_ms, c.message, c.expected, c.actual]);
  return { name: `${base}-red-cases.csv`, type: TYPES.csv, text: csvText(head, lines) };
}

/** Hand a text to the browser as a file to save: a download of what the page holds, nothing is written elsewhere. */
export function saveDoc(doc: ExportDoc): void {
  const url = URL.createObjectURL(new Blob([doc.text], { type: doc.type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = doc.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Put a text on the clipboard; `false`: the browser refused it (the page then shows the text to select). */
export async function copyDoc(doc: ExportDoc): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(doc.text);
    return true;
  } catch {
    return false;
  }
}
