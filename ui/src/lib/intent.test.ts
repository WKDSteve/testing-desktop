import { describe, expect, it } from 'vitest';
import { INTENT_MAX_BYTES, taskIntent } from './intent';
import { findingsOf } from './model';
import example from './wkd-intent/tasks.new.json';

/** The finding of the golden example of appkit, as the page reads it from a `findings` document. */
function finding(change: Record<string, unknown> = {}) {
  const [f] = findingsOf({ findings: [{ ...example.finding, ...change }] });
  if (!f) throw new Error('the example is a finding');
  return f;
}

describe('an intent for a task from a finding', () => {
  it('is the document of the golden example of the schema', () => {
    const text = taskIntent(finding());
    expect(JSON.parse(text ?? '')).toEqual(example);
  });

  it('carries the finding as the engine wrote it, with fields the page does not show', () => {
    const doc = JSON.parse(taskIntent(finding({ later: { field: 1 } })) ?? '') as { finding: Record<string, unknown> };
    expect(doc.finding['area']).toBe('example.nvim');
    expect(doc.finding['sha']).toBe(example.finding.sha);
    expect(doc.finding['later']).toEqual({ field: 1 });
  });

  it.each(['private', 'unclassified', '', null, undefined, 7])('is not made for a finding of class %j', (cls) => {
    expect(taskIntent(finding({ class: cls }))).toBeNull();
  });

  it('is made for the two classes that may leave', () => {
    for (const cls of ['public', 'internal']) expect(taskIntent(finding({ class: cls }))).not.toBeNull();
  });

  it('is not made larger than a target takes, measured in bytes', () => {
    // 3 bytes each in UTF-8: fewer characters than the limit, more bytes
    expect(taskIntent(finding({ excerpt: '€'.repeat(INTENT_MAX_BYTES / 3) }))).toBeNull();
    expect(taskIntent(finding({ excerpt: 'x'.repeat(4096) }))).not.toBeNull();
  });
});
