/**
 * @jest-environment jsdom
 */
import { act } from 'react-dom/test-utils';
import fs from 'fs';
import path from 'path';
import { userDataDir } from '../src/lib/middle';
import { SAVE_AFTER } from '../src/app/container/sqlconsole/useDraft';
import { openDrafts } from '../src/lib/sqlconsole/drafts';
import { collectUnsaved, settleUnsaved } from '../src/lib/unsaved';
import {
  PASSWORD, harness, mount, outcomeOf, press, rowsItem, runs, tab, unmount,
} from './sqlconsole_ui_fake';

/* eslint-disable global-require */
jest.mock('components', () => require('./sqlconsole_components_fake').componentsMock(), { virtual: true });
jest.mock('../src/lib/middle', () => require('./sqlconsole_components_fake').middleMock());
jest.mock('../src/lib/sqlconsole/run', () => ({ startRun: jest.fn() }));
jest.mock('../src/lib/listener', () => ({ addDomResize: jest.fn(), removeDomResize: jest.fn() }));
jest.mock('../src/lib/event_tool', () => ({ Copy: jest.fn() }));
jest.mock('../src/components/splitter', () => require('./sqlconsole_components_fake').splitterMock());
jest.mock('../src/components/splitter/style/index.less', () => ({}));
jest.mock('../src/components/resultgrid',
  () => require('./sqlconsole_components_fake').gridMock());
jest.mock('../src/app/container/sqlconsole/style/index.less', () => ({}));
jest.mock('../src/app/container/sqlconsole/catalog/style/index.less', () => ({}));
jest.mock('../src/lib/sqlconsole/catalog/target', () => require('./sqlconsole_catalog_fixtures').targetMock());
/* eslint-enable global-require */

harness();

describe('the draft', () => {
  const file = () => path.join(
    userDataDir(), 'sql_drafts', fs.readdirSync(path.join(userDataDir(), 'sql_drafts'))[0], '1.json');

  test('is written a moment after typing, and at once when the tab goes', () => {
    jest.useFakeTimers();
    try {
      const ace = mount({ projectFile: path.join(userDataDir(), 'p.pdma.json') });
      act(() => ace.type('SELECT 1'));
      expect(fs.existsSync(path.join(userDataDir(), 'sql_drafts'))).toBe(false);
      act(() => { jest.advanceTimersByTime(SAVE_AFTER + 1); });
      expect(JSON.parse(fs.readFileSync(file(), 'utf8')).text).toBe('SELECT 1');
      act(() => ace.type('SELECT 2'));
      unmount();
      expect(JSON.parse(fs.readFileSync(file(), 'utf8')).text).toBe('SELECT 2');
    } finally {
      jest.useRealTimers();
    }
  });

  test('is read when the tab opens', () => {
    const projectFile = path.join(userDataDir(), 'p.pdma.json');
    const ace = mount({ projectFile });
    act(() => ace.type('SELECT 1'));
    unmount();
    const again = mount({ projectFile });
    expect(again.getValue()).toBe('SELECT 1');
    expect(tab.container.querySelectorAll('select')[2].value).toBe('1000');
  });

  test('never holds a password', () => {
    const ace = mount({ projectFile: path.join(userDataDir(), 'p.pdma.json') });
    act(() => ace.type('SELECT 1'));
    unmount();
    expect(fs.readFileSync(file(), 'utf8')).not.toContain(PASSWORD);
  });
});

describe('what closing the window would lose', () => {
  // the drafts of projects without a file are shared by every test of this file
  beforeEach(() => {
    const kept = openDrafts('');
    kept.ids().forEach(id => kept.write({ id, text: '' }));
  });

  // as the close guard asks: every source settles first, then says what it holds
  const lost = (leaving) => {
    settleUnsaved();
    return collectUnsaved(leaving);
  };

  test('a query that runs is reported as running, until it ends, for the window and for the project', () => {
    const ace = mount({ projectFile: path.join(userDataDir(), 'p.pdma.json') });
    expect(lost('window')).toMatchObject({ running: [], drafts: [] });
    act(() => ace.type('SELECT 1'));
    press(ace);
    expect(lost('window').running).toEqual(['SQL 查詢']);
    expect(lost('project').running).toEqual(['SQL 查詢']);
    act(() => runs[0].finish(outcomeOf(runs[0].plan, [[rowsItem]])));
    expect(lost('window').running).toEqual([]);
  });

  test('a running query is no longer reported once its tab is gone', () => {
    const ace = mount({ projectFile: path.join(userDataDir(), 'p.pdma.json') });
    act(() => ace.type('SELECT 1'));
    press(ace);
    unmount();
    expect(lost('window')).toMatchObject({ running: [], drafts: [] });
  });

  test('text in a project without a file is reported when the window goes, also after its tab is gone, and not when the project closes', () => {
    const ace = mount({ projectFile: '', draftId: '41' });
    expect(lost('window').drafts).toEqual([]);
    act(() => ace.type('SELECT 1'));
    expect(lost('window').drafts).toEqual(['SQL 查詢']);
    expect(lost('project').drafts).toEqual([]);
    unmount();
    expect(lost('window').drafts).toEqual(['SQL 查詢']);
    expect(lost('project').drafts).toEqual([]);
    // the text comes back in the next tab of that number; emptied, nothing is left to lose
    const again = mount({ projectFile: '', draftId: '41' });
    expect(again.getValue()).toBe('SELECT 1');
    act(() => again.type('   '));
    expect(lost('window').drafts).toEqual([]);
  });

  test('text in a project that has a file is safe: nothing is reported', () => {
    const ace = mount({ projectFile: path.join(userDataDir(), 'p.pdma.json') });
    act(() => ace.type('SELECT 1'));
    expect(lost('window')).toMatchObject({ running: [], drafts: [] });
  });
});

