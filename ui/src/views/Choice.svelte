<script lang="ts" generics="T extends string | number">
  // One of a few, side by side: radio buttons drawn as one control, so the arrow keys and the words of a screen reader
  // are the browser's own.
  let {
    legend,
    hint,
    options,
    value,
    onchange,
  }: { legend: string; hint: string; options: { value: T; label: string }[]; value: T; onchange: (value: T) => void } = $props();

  const name = $props.id();
</script>

<fieldset data-hint={hint}>
  <legend>{legend}</legend>
  {#each options as o (o.value)}
    <label data-hint={hint}><input type="radio" {name} checked={o.value === value} onchange={() => onchange(o.value)} />{o.label}</label>
  {/each}
</fieldset>

<style>
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    display: inline-flex;
    flex-wrap: wrap;
  }
  legend {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  label {
    position: relative;
    display: inline-flex;
    align-items: center;
    min-block-size: 2.25rem;
    box-sizing: border-box;
    padding-inline: 0.75rem;
    margin-inline-end: -1px;
    border: 1px solid var(--line);
    background: var(--surface);
    cursor: pointer;
  }
  label:first-of-type {
    border-start-start-radius: var(--radius);
    border-end-start-radius: var(--radius);
  }
  label:last-of-type {
    border-start-end-radius: var(--radius);
    border-end-end-radius: var(--radius);
  }
  label:has(:checked) {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
  }
  @media (forced-colors: active) {
    label:has(:checked) {
      forced-color-adjust: none;
      background: Highlight;
      color: HighlightText;
    }
  }
  label:has(:focus-visible) {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
    z-index: 1;
  }
  input {
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
</style>
