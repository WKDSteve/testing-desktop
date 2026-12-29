// Sending the request about a step of a sheet to an AI: what the hub says about where it would go
// (`sheet-step/explain-target`) and what comes back (`sheet-step/explain-send`). The page sends no text: it names the
// step and the kind of the request it shows, and the hub sends the request the run built for them.

import type { ExplainKind } from './step';

/** Where a request would go, as the page shows it before it offers to send. */
export type ExplainTarget =
  /** Not asked yet, or the answer is on its way. */
  | { state: 'unknown' }
  /** This hub has no setting for sending: the request can only be copied. */
  | { state: 'off' }
  | { state: 'ready'; dataClass: string; provider: string; model: string | null }
  /** Sending is set up, but this request may not go (the policy, the policy file, the entry of ai.nvim). */
  | { state: 'refused'; dataClass: string; kind: string; message: string };

/** The answer of the AI to the request about one step. */
export interface ExplainAnswer {
  n: number;
  kind: ExplainKind;
  provider: string;
  model: string | null;
  text: string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
/** The fields of an object, or `null` for anything else. */
const fields = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
/** Who answers: the provider and its model, `null` for the default one. */
const who = (doc: Record<string, unknown>): { provider: string; model: string | null } => ({
  provider: text(doc['provider']),
  model: text(doc['model']) || null,
});

/** The document of `sheet-step/explain-target`; anything else is a refusal, never a target. */
export function targetOf(doc: unknown): ExplainTarget {
  const d = fields(doc);
  if (d && d['configured'] !== true) return { state: 'off' };
  const dataClass = text(d?.['data_class']);
  const refused = fields(d?.['refused']);
  const to = d && who(d);
  if (refused || !to?.provider || dataClass === '') {
    return { state: 'refused', dataClass, kind: refused ? text(refused['kind']) : 'protocol', message: text(refused?.['message']) };
  }
  return { state: 'ready', dataClass, ...to };
}

/** The document of `sheet-step/explain-send`, for the request about step `n`; `null` when it is not one. */
export function answerOf(doc: unknown, n: number, kind: ExplainKind): ExplainAnswer | null {
  const d = fields(doc);
  const target = fields(d?.['target']);
  const from = target && who(target);
  if (typeof d?.['text'] !== 'string' || !from?.provider) return null;
  return { n, kind, ...from, text: d['text'] };
}
