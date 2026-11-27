/**
 * @jest-environment jsdom
 */
import { ensureGlossaryHeader } from '../src/lib/glossary_header';
import {
  transformationData, getFullColumns, getViewColumn, getLogicHeaders,
} from '../src/lib/datasource_util';
import empty from '../src/lib/template/empty.json';
import shop from '../src/lib/template/电商商城.pdma.json';

jest.mock('components', () => ({ FormatMessage: { string: ({ id }) => id } }), { virtual: true });
jest.mock('electron', () => ({ ipcRenderer: {}, shell: {} }), { virtual: true });
jest.mock('@electron/remote', () => ({ app: { getPath: () => '' }, dialog: {} }), { virtual: true });
jest.mock('../src/lib/cache', () => ({
  getAllTabData: () => ({}), getMemoryCache: () => undefined, replaceDataByTabId: () => {},
}));
jest.mock('../src/lib/middle', () => ({}));

const keys = headers => headers.map(h => h.refKey);

describe('the business term column of the field grid', () => {
  const old = () => ({
    profile: {
      headers: [{ refKey: 'defKey' }, { refKey: 'comment', enable: true }, { refKey: 'extProps' }],
    },
    entities: [
      { id: 'e1', headers: [{ refKey: 'defKey' }, { refKey: 'comment' }, { refKey: 'extProps' }] },
      { id: 'e2', headers: [{ refKey: 'defKey' }] },
      { id: 'e3', headers: [] },
    ],
    views: [{ id: 'v1', headers: [{ refKey: 'defKey' }] }],
  });

  test('a project made before the column gets it once, after the comment column', () => {
    const next = ensureGlossaryHeader(old());
    expect(keys(next.profile.headers)).toEqual(['defKey', 'comment', 'glossaryRefs', 'extProps']);
    expect(next.profile.headers[2]).toEqual({
      refKey: 'glossaryRefs', hideInGraph: true, freeze: false, enable: true,
    });
    expect(keys(next.entities[0].headers)).toEqual(['defKey', 'comment', 'glossaryRefs', 'extProps']);
    expect(next.entities[0].headers[2]).toEqual({ refKey: 'glossaryRefs', hideInGraph: true, freeze: false });
    expect(keys(next.entities[1].headers)).toEqual(['defKey', 'glossaryRefs']);
    expect(next.entities[2].headers).toEqual([]);
    expect(next.views).toEqual(old().views);
    expect(ensureGlossaryHeader(next)).toBe(next);
  });

  test('a column the user switched off stays off', () => {
    const project = old();
    project.profile.headers.push({ refKey: 'glossaryRefs', enable: false });
    const next = ensureGlossaryHeader(project);
    expect(next.profile.headers.find(h => h.refKey === 'glossaryRefs').enable).toBe(false);
    expect(keys(next.entities[0].headers)).toContain('glossaryRefs');
  });

  test('the templates shipped with the app open with the column', () => {
    const next = ensureGlossaryHeader(JSON.parse(JSON.stringify(shop)));
    expect(next.profile.headers.filter(h => h.refKey === 'glossaryRefs')).toHaveLength(1);
    next.entities.forEach(e => expect(e.headers.filter(h => h.refKey === 'glossaryRefs')).toHaveLength(1));
    expect(empty.profile.headers.filter(h => h.refKey === 'glossaryRefs')).toHaveLength(1);
    expect(keys(empty.profile.headers).indexOf('glossaryRefs'))
      .toBe(keys(empty.profile.headers).indexOf('comment') + 1);
    expect(ensureGlossaryHeader(empty)).toBe(empty);
  });

  test('opening an older project adds it', () => {
    const opened = transformationData(JSON.parse(JSON.stringify(shop)));
    expect(opened.profile.headers.some(h => h.refKey === 'glossaryRefs')).toBe(true);
  });

  test('tables and logic entities list it, views do not', () => {
    expect(getFullColumns().some(c => c.newCode === 'glossaryRefs')).toBe(true);
    expect(getViewColumn().some(c => c.newCode === 'glossaryRefs')).toBe(false);
    expect(getLogicHeaders().some(c => c.refKey === 'glossaryRefs')).toBe(true);
  });
});
