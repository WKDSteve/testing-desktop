<script lang="ts">
  // A small button that copies a text that is not shown whole beside it (a case with its message): an icon with a name
  // for a screen reader, and a short word that says how it went, for eyes and screen reader alike.
  import type { Key } from '../lib/i18n';

  let {
    text,
    label,
    t,
  }: {
    text: string;
    /** What the button copies, as its name. */
    label: string;
    t: (key: Key, params?: Record<string, string | number>) => string;
  } = $props();

  let outcome = $state<'idle' | 'copied' | 'failed'>('idle');
  // A new text has not been copied yet.
  $effect(() => {
    void text;
    outcome = 'idle';
  });

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      outcome = 'copied';
    } catch {
      outcome = 'failed';
    }
  }
</script>

<span class="copy-icon">
  <button type="button" aria-label={label} title={label} onclick={() => void copy()}>
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4V5a1 1 0 0 1 1-1h10v1" />
    </svg>
  </button>
  <span class="outcome" class:bad={outcome === 'failed'} role="status">
    {outcome === 'copied' ? t('copy.copied') : outcome === 'failed' ? t('copy.failed') : ''}
  </span>
</span>

<style>
  .copy-icon {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    flex: none;
  }
  button {
    display: inline-grid;
    place-items: center;
    min-width: 2.75rem;
    min-height: 2.75rem;
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    cursor: pointer;
  }
  button:hover {
    border-color: var(--accent);
  }
  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
  }
  .outcome {
    color: var(--muted);
    font-size: 0.75em;
  }
  .outcome.bad {
    color: var(--bad);
  }
</style>
