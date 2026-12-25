// The class that ties the styles of a component to its markup, short: it stands at nearly every element and selector of
// the page (some 1900 times), and Svelte's own `svelte-1abc2de` made 25 kB of the build of it.
//
// It comes from the path of the component as Svelte's own does, so the same source gives the same build. Two components
// with one class would share their styles: the build then fails and names both.

/** What Svelte hands to `cssHash`: its hash function, the styles and the file of the component. */
export interface Scoped {
  hash: (text: string) => string;
  css: string;
  filename: string;
}

/** A `cssHash` for the compiler, which remembers the classes it gave. */
export function scopeClass(): (of: Scoped) => string {
  const given = new Map<string, string>();
  return ({ hash, css, filename }) => {
    const from = filename === '(unknown)' ? css : filename;
    // no class of the source starts with `s-`
    const name = `s-${hash(from).slice(0, 4)}`;
    const other = given.get(name);
    if (other !== undefined && other !== from) throw new Error(`scopeClass: ${name} is the class of ${other} and of ${from}: take one character more`);
    given.set(name, from);
    return name;
  };
}
