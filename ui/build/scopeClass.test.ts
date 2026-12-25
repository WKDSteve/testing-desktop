import { describe, expect, it } from 'vitest';
import { compile } from 'svelte/compiler';
import config from '../svelte.config.js';
import { scopeClass } from './scopeClass';

const of = (filename: string, hash = (text: string) => text, css = 'p{}') => ({ hash, css, filename });

describe('scopeClass', () => {
  it('is what the setup of the page gives the compiler: the same short class in the styles and in the markup', () => {
    const { css, js } = compile('<p>a</p><style>p { color: red }</style>', { ...config.compilerOptions, filename: 'src/views/A.svelte' });
    const [, name] = /p\.(s-[a-z0-9]{1,4}) /.exec(css?.code ?? '') ?? [];
    expect(name).toBeDefined();
    expect(js.code).toContain(`class="${name}"`);
  });

  it('gives a component the same class again, and two components two', () => {
    const give = scopeClass();
    expect([give(of('abcd1')), give(of('abcd1')), give(of('bcde1'))]).toEqual(['s-abcd', 's-abcd', 's-bcde']);
    expect(give(of('(unknown)', undefined, 'wxyz'))).toBe('s-wxyz');
  });

  it('fails the build when two components would share a class', () => {
    const give = scopeClass();
    give(of('abcd1'));
    expect(() => give(of('abcd2'))).toThrow(/s-abcd is the class of abcd1 and of abcd2/);
  });
});
