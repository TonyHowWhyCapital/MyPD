/**
 * @jest-environment jsdom
 */
import '../src/lib/Math';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import shopTemplate from '../src/lib/template/电商商城.pdma.json';
import schoolTemplate from '../src/lib/template/教学管理系统.pdma.json';

jest.mock('components', () => {
  /* eslint-disable global-require */
  const R = require('react');
  const lookup = (id, data) => `${require('lodash').get(require('../src/lang').default.zhTW, id, `MISSING:${id}`)}`
    .replace(/\{(\w+)\}/g, (all, k) => (data && data[k] !== undefined ? data[k] : all));
  /* eslint-enable global-require */
  const FormatMessage = ({ id, data }) => lookup(id, data);
  FormatMessage.string = ({ id, data }) => lookup(id, data);
  const Radio = ({ value, children }) => R.createElement('label', { 'data-radio': value }, children);
  Radio.RadioGroup = ({ value, children }) => R.createElement('div', { 'data-group': value }, children);
  return {
    FormatMessage,
    Button: ({ children }) => R.createElement('button', null, children),
    Message: { error: () => {} },
    Radio,
    openModal: () => ({ close: () => {} }),
  };
}, { virtual: true });
jest.mock('../src/lib/cache', () => ({
  getAllTabData: () => ({}), getMemoryCache: () => undefined, replaceDataByTabId: () => {},
}));
jest.mock('../src/lib/middle', () => ({}));

const { TransferBody, LIST_CAP } = require('../src/app/container/projectexplorer/TransferDialog');

const clone = x => JSON.parse(JSON.stringify(x));
const shop = () => clone(shopTemplate);
const school = () => clone(schoolTemplate);
const render = (props) => renderToStaticMarkup(React.createElement(TransferBody, {
  sourceName: '來源專案',
  targetName: '目前專案',
  lang: 'zhTW',
  tabs: {},
  ...props,
}));
const pick = (ds, n) => ({ entities: ds.entities.slice(0, n).map(e => e.id) });

describe('the copy confirmation dialog body', () => {
  test('names both projects and lists what is new, without a choice when nothing exists', () => {
    const source = shop();
    const html = render({ target: school(), source, selection: pick(source, 3) });
    expect(html).toContain('「來源專案」');
    expect(html).toContain('「目前專案」');
    expect(html).toContain('新增 3 項');
    source.entities.slice(0, 3).forEach(e => expect(html).toContain(e.defKey));
    expect(html).not.toContain('data-radio');
    expect(html).toContain('連帶帶入');
    expect(html).toContain('儲存專案之前不會寫入磁碟');
  });

  test('items already in the current project show the skip or replace choice, skip first', () => {
    const source = shop();
    const html = render({ target: shop(), source, selection: pick(source, 2) });
    expect(html).toContain('已存在 2 項');
    expect(html).toContain('data-group="skip"');
    expect(html).toContain('略過已存在的項目');
    expect(html).toContain('以來源取代');
    expect(html).not.toContain('新增 2 項');
  });

  test('replace explains what happens to a table', () => {
    const source = shop();
    const html = render({ target: shop(), source, selection: pick(source, 1), initialOnExisting: 'replace' });
    expect(html).toContain('data-group="replace"');
    expect(html).toContain('只有目前專案才有的欄位會保留');
  });

  test('a long list shows the first names, the total and a way to expand', () => {
    const source = shop();
    const n = source.entities.length;
    expect(n).toBeGreaterThan(LIST_CAP);
    const html = render({ target: school(), source, selection: pick(source, n) });
    expect(html).toContain(`新增 ${n} 項`);
    expect(html).toContain(`…等 ${n} 項`);
    expect(html).toContain('展開全部');
    expect(html).toContain(source.entities[LIST_CAP - 1].defKey);
    expect(html).not.toContain(source.entities[LIST_CAP].defKey);
  });

  test('replace is blocked while an open tab has unsaved edits of a table it would overwrite', () => {
    const source = shop();
    const target = shop();
    const tabs = { a: { type: 'entity', data: { id: target.entities[0].id }, isInit: false } };
    const html = render({
      target, source, selection: pick(source, 2), tabs, initialOnExisting: 'replace',
    });
    expect(html).toContain('請先儲存或關閉這些分頁');
    expect(html).toContain(target.entities[0].defKey);
    const clean = render({
      target, source, selection: pick(source, 2), tabs: {}, initialOnExisting: 'replace',
    });
    expect(clean).not.toContain('請先儲存或關閉這些分頁');
  });
});
