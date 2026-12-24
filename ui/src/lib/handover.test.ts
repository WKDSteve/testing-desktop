import { describe, expect, it } from 'vitest';
import { handoverOf, isRuleId, isTaskId } from './handover';

describe('what the hub says about a hand-over', () => {
  it('names the tasks of a finding by its fingerprint', () => {
    const h = handoverOf({
      tasks_app: { installed: true, running: false },
      links: { '87cb590a26d45ba9': [{ id: 'alpha.nvim/fix-adds', status: 'open' }], '0131da64ae656bac': [] },
      why: null,
    });
    expect(h.tasksApp).toEqual({ installed: true, running: false });
    expect(h.links?.get('87cb590a26d45ba9')).toEqual([{ id: 'alpha.nvim/fix-adds', status: 'open' }]);
    expect(h.links?.has('0131da64ae656bac')).toBe(false);
  });

  it('shows only an id of the form of a task id, whatever the hub sent', () => {
    const h = handoverOf({
      tasks_app: 'yes',
      links: {
        '87cb590a26d45ba9': [{ id: '../../escape' }, { id: 'a/b/c' }, { id: 'javascript:alert(1)' }, { id: 'a.nvim/ok', status: 'A B' }, 7, null],
        'not a fingerprint': [{ id: 'a/b' }],
      },
    });
    expect(h.tasksApp).toBeNull();
    expect([...(h.links ?? [])]).toEqual([['87cb590a26d45ba9', [{ id: 'a.nvim/ok', status: null }]]]);
  });

  it('keeps "not asked" apart from "none"', () => {
    expect(handoverOf({ tasks_app: null, links: null, why: 'no_vault' }).links).toBeNull();
    expect(handoverOf({ links: {} }).links?.size).toBe(0);
    for (const odd of [null, 'x', 7, [], { links: [] }]) expect(handoverOf(odd).links).toBeNull();
  });

  it('reads rules-desktop beside tasks-desktop, and knows the form of a rule id', () => {
    const h = handoverOf({ tasks_app: null, rules_app: { installed: true, running: 'yes' }, links: null });
    expect(h.rulesApp).toEqual({ installed: true, running: false });
    expect(handoverOf({ links: {} }).rulesApp).toBeNull();
    for (const id of ['LUA-01', 'NEW-48', 'A-1', 'TRISUPCASE-15', 'K8S-0001']) expect(isRuleId(id)).toBe(true);
    for (const id of ['', 'luacheck', 'lua-01', 'LUA-', '-01', 'LUA-00001', '8K-01', 'LUA_01', 'LUA-01-02', '--rule', 'LUA-01 ', 'LUA-01\n', 7, null]) expect(isRuleId(id)).toBe(false);
  });

  it('knows the form of a task id', () => {
    for (const id of ['alpha.nvim/fix-adds', 'ALL/a_b.c', 'hub-desktop/hub-apps-verschraenken']) expect(isTaskId(id)).toBe(true);
    for (const id of ['', 'a', 'a/', '/b', 'a/b/c', '.a/b', 'a/-b', 'a/b c', 'a/..b', 'a/b#x', 'a/b?x=1', 7, null, 'a/' + 'x'.repeat(300)]) expect(isTaskId(id)).toBe(false);
  });
});
