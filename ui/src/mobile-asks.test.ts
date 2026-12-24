// A question of the phone page goes with the part of the page that asked. When a reload takes that part away (the run
// turned green, the repository or the pairing is gone), its box is removed without an answer: a flag that stays set
// would open the question again by itself the next time the part is there, perhaps for another repository. This test
// reads the component, as mobile-signout.test.ts does.

import { describe, expect, it } from 'vitest';

const COMPONENTS = import.meta.glob('./mobile/*.svelte', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const page = COMPONENTS['./mobile/MobilePage.svelte'] ?? '';

describe('a question the page took away does not come back by itself', () => {
  it('forgets the restart question when the restart is not offered any more', () => {
    expect(page).toMatch(/const offersRerun = \$derived\(red && canRerun && phone\?\.confirm === true && !reader\?\.machinesView\);/);
    expect(page).toMatch(/\$effect\(\(\) => \{\s*if \(!offersRerun\) askRerun = false;\s*\}\);/);
  });

  it('forgets the unpair question when the pairing is gone', () => {
    expect(page).toMatch(/\$effect\(\(\) => \{\s*if \(!phone\?\.paired\) askUnpair = false;\s*\}\);/);
  });
});
