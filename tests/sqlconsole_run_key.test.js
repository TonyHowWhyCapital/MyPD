import { isMac, isRunKey, runKeyLabels } from '../src/lib/sqlconsole/run_key';

const press = (key, mods = {}) => ({
  key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods,
});

describe('the run keys on a Mac', () => {
  test('Cmd+Enter and F5 run, Ctrl+Enter does not', () => {
    expect(isRunKey(press('Enter', { metaKey: true }), true)).toBe(true);
    expect(isRunKey(press('F5'), true)).toBe(true);
    expect(isRunKey(press('Enter', { ctrlKey: true }), true)).toBe(false);
  });
});

describe('the run keys elsewhere', () => {
  test('Ctrl+Enter and F5 run, Cmd+Enter does not', () => {
    expect(isRunKey(press('Enter', { ctrlKey: true }), false)).toBe(true);
    expect(isRunKey(press('F5'), false)).toBe(true);
    expect(isRunKey(press('Enter', { metaKey: true }), false)).toBe(false);
  });
});

describe('what is not a run key', () => {
  test.each([true, false])('with a wrong set of modifiers (Mac: %s)', (mac) => {
    const mod = mac ? 'metaKey' : 'ctrlKey';
    const wrong = mac ? 'ctrlKey' : 'metaKey';
    expect(isRunKey(press('Enter', { [mod]: true, shiftKey: true }), mac)).toBe(false);
    expect(isRunKey(press('Enter', { [mod]: true, altKey: true }), mac)).toBe(false);
    expect(isRunKey(press('Enter', { [mod]: true, [wrong]: true }), mac)).toBe(false);
    expect(isRunKey(press('Enter', { [mod]: true, isComposing: true }), mac)).toBe(false);
    expect(isRunKey(press('Enter'), mac)).toBe(false);
    expect(isRunKey(press('F5', { [mod]: true }), mac)).toBe(false);
    expect(isRunKey(press('F5', { shiftKey: true }), mac)).toBe(false);
    expect(isRunKey(press('a', { [mod]: true }), mac)).toBe(false);
  });
});

describe('the names of the keys', () => {
  test('each platform has its own, the main key first', () => {
    expect(runKeyLabels(true)).toEqual(['⌘↵', 'F5']);
    expect(runKeyLabels(false)).toEqual(['Ctrl+Enter', 'F5']);
  });

  test('a platform is a Mac by its name', () => {
    expect(isMac('MacIntel')).toBe(true);
    expect(isMac('Win32')).toBe(false);
    expect(isMac('')).toBe(false);
    expect(isMac(undefined)).toBe(false);
  });
});
