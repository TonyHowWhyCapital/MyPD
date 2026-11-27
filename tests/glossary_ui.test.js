import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { buildMatcher, emptyTerm } from '../src/lib/glossary';
import Glossary from '../src/app/container/glossary';
import { GlossaryCell } from '../src/app/container/glossary/FieldTerms';

jest.mock('components', () => {
  /* eslint-disable global-require */
  const R = require('react');
  const lookup = (id, data) => `${require('lodash').get(require('../src/lang').default.zhTW, id, `MISSING:${id}`)}`
    .replace(/\{(\w+)\}/g, (all, k) => (data && data[k] !== undefined ? data[k] : all));
  /* eslint-enable global-require */
  const FormatMessage = ({ id, data }) => lookup(id, data);
  FormatMessage.string = ({ id, data }) => lookup(id, data);
  const tag = name => ({ children, ...props }) => R.createElement(name, {
    value: props.value, placeholder: props.placeholder, readOnly: true,
  }, children);
  const Select = tag('select');
  Select.Option = ({ value, children }) => R.createElement('option', { value }, children);
  const MultipleSelect = ({ children, checkValue }) => R.createElement('div', { 'data-checked': (checkValue || []).join('|') }, children);
  MultipleSelect.Option = ({ value, children }) => R.createElement('i', { 'data-value': value }, children);
  return {
    FormatMessage,
    Button: tag('button'),
    Checkbox: tag('label'),
    Input: tag('input'),
    Text: tag('textarea'),
    Icon: ({ type }) => R.createElement('b', { 'data-icon': type }),
    Tooltip: ({ children }) => children,
    Modal: { confirm: () => {} },
    openModal: () => ({ close: () => {} }),
    Select,
    MultipleSelect,
  };
}, { virtual: true });
jest.mock('../src/app/container/glossary/style/index.less', () => ({}));
jest.mock('../src/lib/middle', () => ({
  openFileOrDirPath: () => {},
  saveFile: () => {},
  getUiState: (key, fallback) => fallback,
  setUiState: () => {},
  fileExists: () => false,
}));

const term = (id, defName, extra = {}) => ({ ...emptyTerm(), id, defName, ...extra });
const terms = [
  term('a', '交易所', { english: 'Exchange', definition: '買賣場所', status: 'approved' }),
  term('b', '帳戶', { status: 'retired' }),
];
const matcher = buildMatcher(terms);
const cell = (f, reading = false) => renderToStaticMarkup(React.createElement(GlossaryCell, {
  f, matcher, currentPrefix: 'chiner', reading, openTerm: () => {}, onEdit: () => {},
}));

describe('the business term cell of the field grid', () => {
  test('a manual link is solid, an automatic match is dashed', () => {
    const html = cell({ defName: '交易所名稱', glossaryRefs: ['b'] });
    expect(html).toMatch(/<span class="chiner-glossary-cell-chip retired">帳戶<\/span>/);
    expect(html).toMatch(/<span class="chiner-glossary-cell-chip auto">交易所<\/span>/);
  });

  test('an excluded match is not shown, the edit icon is', () => {
    const html = cell({ defName: '交易所', glossaryIgnore: ['a'] });
    expect(html).not.toContain('交易所');
    expect(html).toContain('data-icon="fa-plus"');
    expect(cell({ defName: '交易所' })).toContain('data-icon="fa-pencil"');
  });

  test('a read-only grid has no edit icon', () => {
    expect(cell({ defName: '交易所' }, true)).not.toContain('chiner-glossary-cell-edit');
  });
});

describe('the glossary page', () => {
  const dataSource = {
    glossary: terms,
    viewGroups: [{ id: 'g1', defKey: 'TRADE', defName: '交易' }],
    entities: [{
      id: 'e1', defKey: 'ORDERS', defName: '訂單', fields: [{ id: 'f1', defKey: 'exchange_code', defName: '交易所代號', comment: '' }],
    }],
  };
  const page = (param, ds = dataSource) => renderToStaticMarkup(React.createElement(Glossary, {
    prefix: 'chiner', dataSource: ds, param, updateDataSource: () => {}, openField: () => {},
  }));

  test('lists the terms with their status and linked columns', () => {
    const html = page();
    expect(html).not.toContain('MISSING');
    expect(html).toContain('2 個詞彙');
    expect(html).toContain('已核定');
    expect(html).toContain('停用');
    expect(html).toContain('1 個欄位');
    expect(html).toContain('請在左側選擇或新增一個詞彙');
  });

  test('shows the term asked for with the columns that use it', () => {
    const html = page({ defKey: 'a' });
    expect(html).not.toContain('MISSING');
    expect(html).toContain('ORDERS[訂單]');
    expect(html).toContain('exchange_code[交易所代號]');
    expect(html).toContain('自動：名稱、代碼');
    expect(html).toContain('<option selected="" value="approved">已核定</option>');
    expect(html).toContain('data-value="g1">交易</i>');
  });

  test('says so when there are no terms', () => {
    expect(page(undefined, { entities: [] })).toContain('尚無詞彙');
  });

  test('offers to link a shared file when none is linked, and the scope hint', () => {
    const html = page({ defKey: 'a' });
    expect(html).toContain('尚未連結共用詞彙檔');
    expect(html).toContain('連結現有檔案…');
    expect(html).toContain('建立新的共用詞彙檔…');
    expect(html).toContain('請先連結共用詞彙檔，才能設為共用');
    expect(html).toContain('<option selected="" value="project">專案專用</option>');
  });

  test('marks shared terms and says so when the linked file is missing', () => {
    const ds = {
      ...dataSource,
      glossary: [term('a', '交易所', { shared: true }), terms[1]],
      glossaryLink: { path: '/nowhere/team.glossary.json', synced: ['a'] },
    };
    const html = page({ defKey: 'a' }, ds);
    expect(html).not.toContain('MISSING');
    expect(html).toContain('chiner-glossary-shared');
    expect(html).toContain('找不到共用詞彙檔 /nowhere/team.glossary.json，目前使用專案內的副本');
    expect(html).toContain('重新連結');
    expect(html).toContain('<option selected="" value="shared">共用</option>');
    expect(html).toContain('title="/nowhere/team.glossary.json"');
  });
});
