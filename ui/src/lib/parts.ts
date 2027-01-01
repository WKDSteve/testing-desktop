// The phone shows one part of a view at a time, behind tabs (MUI-09); the page on the PC and the web variant show all of
// them below each other. The views are the same: they ask here what the element of a part carries. Nobody set anything
// on a PC, so there it carries nothing.
import { getContext, setContext } from 'svelte';

export interface PanelAttributes {
  role?: 'tabpanel';
  'aria-labelledby'?: string;
  hidden?: boolean;
}

export interface Parts {
  /** The title, the way back and the state stand in the bar of the phone: the view leaves its own out. */
  readonly phone: boolean;
  /** What the element of the part `id` carries. A part that is not shown stays in the page: what was typed is kept. */
  panel(id: string): PanelAttributes;
  /** Show another part of this view. */
  go(id: string): void;
}

const KEY = Symbol('parts');
const WHOLE: Parts = { phone: false, panel: () => ({}), go: () => undefined };

export function setParts(parts: Parts): void {
  setContext(KEY, parts);
}

export function getParts(): Parts {
  return getContext<Parts | undefined>(KEY) ?? WHOLE;
}
