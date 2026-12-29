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

/** The document of `sheet-step/explain-target`; anything else is a refusal, never a target. */
export function targetOf(doc: unknown): ExplainTarget {
  if (typeof doc !== 'object' || doc === null) return { state: 'refused', dataClass: '', kind: 'protocol', message: '' };
  const d = doc as Record<string, unknown>;
  if (d['configured'] !== true) return { state: 'off' };
  const dataClass = text(d['data_class']);
  const refused = d['refused'];
  if (typeof refused === 'object' && refused !== null) {
    const r = refused as Record<string, unknown>;
    return { state: 'refused', dataClass, kind: text(r['kind']), message: text(r['message']) };
  }
  const provider = text(d['provider']);
  if (provider === '' || dataClass === '') return { state: 'refused', dataClass, kind: 'protocol', message: '' };
  const model = text(d['model']);
  return { state: 'ready', dataClass, provider, model: model === '' ? null : model };
}

/** The document of `sheet-step/explain-send`, for the request about step `n`; `null` when it is not one. */
export function answerOf(doc: unknown, n: number, kind: ExplainKind): ExplainAnswer | null {
  if (typeof doc !== 'object' || doc === null) return null;
  const d = doc as Record<string, unknown>;
  const target = d['target'];
  if (typeof d['text'] !== 'string' || typeof target !== 'object' || target === null) return null;
  const t = target as Record<string, unknown>;
  const provider = text(t['provider']);
  if (provider === '') return null;
  const model = text(t['model']);
  return { n, kind, provider, model: model === '' ? null : model, text: d['text'] };
}
