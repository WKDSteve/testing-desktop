<script lang="ts">
  // A short word of a table with the sentence that explains it: shown by the one hint popup of the page
  // (`installTooltips` of appkit-ui, `data-hint`) on hover and when something in it has the focus, and read out after
  // the word (a screen reader gets the sentence without a pointer). The popup lies in the window, not in the table: a
  // table that scrolls sideways (`overflow-x: auto`) clips what stands inside it, also downwards.
  import type { Snippet } from 'svelte';

  let { text, children }: { text: string; children: Snippet } = $props();
</script>

<span class="tip" data-hint={text}>{@render children()}<span class="sr">. {text}</span></span>

<style>
  .tip {
    position: relative;
    display: inline-block;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
