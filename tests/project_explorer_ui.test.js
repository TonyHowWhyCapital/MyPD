import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import ProjectExplorer from '../src/app/container/projectexplorer';

jest.mock('components', () => {
  /* eslint-disable global-require */
  const R = require('react');
  const lookup = (id, data) => `${require('lodash').get(require('../src/lang').default.zhTW, id, `MISSING:${id}`)}`
    .replace(/\{(\w+)\}/g, (all, k) => (data && data[k] !== undefined ? data[k] : all));
  /* eslint-enable global-require */
  const FormatMessage = ({ id, data }) => lookup(id, data);
  FormatMessage.string = ({ id, data }) => lookup(id, data);
  const tag = name => ({ children, ...props }) => R.createElement(name, { value: props.value, readOnly: true }, children);
  const Select = tag('select');
  Select.Option = ({ value, children }) => R.createElement('option', { value }, children);
  return {
    FormatMessage,
    Button: tag('button'),
    Input: tag('input'),
    Select,
    Icon: ({ type }) => R.createElement('b', { 'data-icon': type }),
    ContextMenu: () => null,
    Message: { error: () => {} },
    Modal: { confirm: () => {} },
    openModal: () => ({ close: () => {} }),
  };
}, { virtual: true });
jest.mock('../src/app/container/projectexplorer/style/index.less', () => ({}));
jest.mock('../src/lib/datasource_util', () => ({
  transformationData: d => d,
  validateNeedSave: () => false,
}));
jest.mock('../src/lib/middle', () => ({
  readJsonPromise: () => Promise.reject(new Error('not read in this test')),
  fileExists: path => path !== '/gone/old.json',
  getUiState: (key, fallback) => (key === 'projectGroups'
    ? { groups: [{ id: 'g1', name: '核心系統' }, { id: 'g2', name: '空分組' }], membership: { '/p/now.json': 'g1', '/stale.json': 'g2' } }
    : fallback),
  setUiState: () => {},
  showFileInFolder: () => {},
}));

const histories = [
  { path: '/p/now.json', name: '目前專案' },
  { path: '/p/other.json', name: '另一個專案' },
  { path: '/gone/old.json', name: '搬走的專案' },
];
const render = (extra = {}) => renderToStaticMarkup(React.createElement(ProjectExplorer, {
  prefix: 'chiner',
  config: { data: [{ projectHistories: histories }] },
  dataSource: { entities: [{ id: 'e1', defKey: 'ORDERS', defName: '訂單' }], profile: {} },
  projectInfo: '/p/now.json',
  ...extra,
}));

describe('the project explorer panel', () => {
  test('groups, the ungrouped node and the project rows render', () => {
    const html = render();
    expect(html).toContain('專案總管');
    expect(html).toContain('新增分組');
    expect(html).toContain('核心系統');
    expect(html).toContain('空分組');
    expect(html).toContain('未分組');
    expect(html).toContain('另一個專案');
  });

  test('the current project is marked and expanded with its live categories', () => {
    const html = render();
    expect(html).toMatch(/chiner-project-explorer-row-current[^>]*>.*?目前專案<\/span>.*?<span class="chiner-project-explorer-row-badge">目前<\/span>/);
    expect(html).toMatch(/首頁封面.*資料表/);
    expect(html).toContain('資料表');
    expect(html).toContain('業務詞彙表');
    expect(html).toContain('報告範本');
  });

  test('a project whose file is gone is greyed and labelled', () => {
    const html = render();
    expect(html).toMatch(/chiner-project-explorer-row-missing[^>]*>.*?搬走的專案.*?檔案不存在/);
  });

  test('only project rows can be dragged', () => {
    const html = render();
    const draggable = html.match(/<div[^>]*draggable="true"[^>]*>/g) || [];
    expect(draggable).toHaveLength(3);
    draggable.forEach(tag => expect(tag).toContain('project-explorer-row-project'));
  });

  test('a hidden panel renders nothing', () => {
    expect(render({ active: false })).toBe('');
  });
});
