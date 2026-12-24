// The stand-in programs of a test case (`fakes` of testing-case/1) as rows of the page: a name, and what the program
// prints and ends with. The file has a list of names while no program answers anything, and an object of names once one
// does. Whether a value is right is the core's to say; the page keeps only what the file could not hold: an answer
// without a name, and a name twice in an object.

import { textOf } from './head';

/** What a stand-in answers, in the order the page shows it. */
export const FAKE_PARTS = ['stdout', 'stderr', 'exit_code', 'sleep_ms'] as const;
export type FakePart = (typeof FAKE_PARTS)[number];

export interface FakeRow {
  name: string;
  /** Each part as typed; empty: the program does not have it. */
  answer: Record<FakePart, string>;
  /** Further fields of the answer the page does not know: kept as they are. */
  rest: Record<string, unknown>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPart = (key: string): key is FakePart => (FAKE_PARTS as readonly string[]).includes(key);

export function emptyFake(name = ''): FakeRow {
  return { name, answer: { stdout: '', stderr: '', exit_code: '', sleep_ms: '' }, rest: {} };
}

/** The stand-ins of a file as rows; a value of another form has none (the core says what is wrong with it). */
export function fakeRows(value: unknown): FakeRow[] {
  if (Array.isArray(value)) return value.map((name) => emptyFake(textOf(name)));
  if (!isObject(value)) return [];
  return Object.entries(value).map(([name, answer]) => {
    const row = emptyFake(name);
    for (const [key, v] of Object.entries(isObject(answer) ? answer : {})) {
      if (isPart(key)) row.answer[key] = textOf(v);
      else row.rest[key] = v;
    }
    return row;
  });
}

/** Whether a stand-in answers anything. */
export function answers(row: FakeRow): boolean {
  return FAKE_PARTS.some((part) => row.answer[part] !== '') || Object.keys(row.rest).length > 0;
}

/** A row the file cannot hold: an answer without a name, or a name that is there already. */
export type FakeFault = 'unnamed' | 'twice';

function answerOf(row: FakeRow): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row.rest };
  for (const part of FAKE_PARTS) {
    const text = row.answer[part];
    if (text === '') continue;
    const number = part === 'exit_code' || part === 'sleep_ms';
    // a whole number becomes a number, any other text stays as typed: the core marks it
    out[part] = number && /^\s*\d+\s*$/.test(text) ? Number(text) : text;
  }
  return out;
}

/** The value of the rows for the file, `undefined` when there is none, or the faults by row: then nothing is handed on. */
export function fakesValue(rows: readonly FakeRow[]): { value: string[] | Record<string, unknown> | undefined; faults: Record<number, FakeFault> } {
  const faults: Record<number, FakeFault> = {};
  const named: FakeRow[] = [];
  const mapped = rows.some(answers);
  rows.forEach((row, i) => {
    const name = row.name.trim();
    if (name === '') {
      if (answers(row)) faults[i] = 'unnamed';
      return; // a row just added
    }
    // twice in a list is said by the core; an object would lose one of them
    if (mapped && named.some((n) => n.name === name)) faults[i] = 'twice';
    named.push({ ...row, name });
  });
  if (named.length === 0) return { value: undefined, faults };
  // `fromEntries`: a program called `__proto__` is a name like any other (the core refuses it)
  const value = mapped ? (Object.fromEntries(named.map((row) => [row.name, answerOf(row)])) as Record<string, unknown>) : named.map((row) => row.name);
  return { value, faults };
}
