/**
 * @jest-environment jsdom
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { toolTab, toolTabTypes } from '../src/app/main/toolTabs';
import { allType } from '../src/lib/datasource_util';

jest.mock('components', () => {
  /* eslint-disable global-require */
  const lookup = (id, data) => `${require('lodash').get(require('../src/lang').default.zhTW, id, `MISSING:${id}`)}`
    .replace(/\{(\w+)\}/g, (all, k) => (data && data[k] !== undefined ? data[k] : all));
  /* eslint-enable global-require */
  return { FormatMessage: { string: ({ id, data }) => lookup(id, data) } };
}, { virtual: true });
jest.mock('electron', () => ({ ipcRenderer: {}, shell: {} }), { virtual: true });
jest.mock('@electron/remote', () => ({ app: { getPath: () => '' }, dialog: {} }), { virtual: true });
jest.mock('../src/lib/cache', () => ({
  getAllTabData: () => ({}), getMemoryCache: () => undefined, replaceDataByTabId: () => {},
}));
jest.mock('../src/lib/middle', () => ({}));
jest.mock('../src/app/container/glossary', () => () => 'glossary');
jest.mock('../src/app/container/sqlconsole', () => ({ draftId }) => `query ${draftId}`);

const shell = {
  hasRender: () => {}, hasDestroy: () => {},
};

describe('the table of tool tabs', () => {
  test('no tool tab type is a collection of the project file', () => {
    const modelTypes = allType.map(t => t.type);
    expect(toolTabTypes().length).toBeGreaterThan(0);
    toolTabTypes().forEach(type => expect(modelTypes).not.toContain(type));
  });

  test('a model type or an inherited property name is not a tool tab', () => {
    expect(toolTab('entity')).toBeNull();
    expect(toolTab('constructor')).toBeNull();
    expect(toolTab('glossary')).not.toBeNull();
  });

  test('the query tab is titled by the number of its draft', () => {
    const tab = { tabKey: '3', menuKey: '3', type: 'sqlConsole' };
    expect(toolTab('sqlConsole').title(tab)).toBe('SQL 查詢 3');
    expect(toolTab('sqlConsole').style).toEqual({ overflow: 'hidden' });
    expect(renderToStaticMarkup(<div>{toolTab('sqlConsole').render(tab, shell)}</div>))
      .toContain('query 3');
  });

  test('the glossary tab keeps its title and icon', () => {
    expect(toolTab('glossary').title()).toBe('業務詞彙表');
    expect(toolTab('glossary').icon).toBe('fa-book');
  });
});
