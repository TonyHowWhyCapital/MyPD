/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act } from 'react-dom/test-utils';
import crypto from 'crypto';
import { Modal, Message } from 'components';
import ImportConn from '../src/app/container/dbconnect/ImportConn';
import base from '../src/lib/template/empty.json';

let mockLibrary = [];
let mockPicked = '';
let mockFiles = {};

jest.mock('components', () => {
  /* eslint-disable global-require */
  const R = require('react');
  const lookup = (id, data) => `${require('lodash').get(require('../src/lang').default.zhTW, id, `MISSING:${id}`)}`
    .replace(/\{(\w+)\}/g, (all, k) => (data && data[k] !== undefined ? data[k] : all));
  /* eslint-enable global-require */
  const FormatMessage = ({ id, data }) => lookup(id, data);
  FormatMessage.string = ({ id, data }) => lookup(id, data);
  return {
    FormatMessage,
    Button: ({ children, onClick }) => R.createElement('button', { onClick }, children),
    Radio: ({ checked, onChange }) => R.createElement('input', { type: 'radio', checked, onChange }),
    Icon: ({ type }) => R.createElement('i', { className: type }),
    Modal: { confirm: jest.fn(), error: jest.fn() },
    Message: { success: jest.fn() },
  };
}, { virtual: true });
jest.mock('../src/components/gridview', () => {
  /* eslint-disable global-require */
  const R = require('react');
  /* eslint-enable global-require */
  return {
    SimpleGrid: ({ rows, columns, rowKey, rowProps }) => R.createElement('table', null,
      R.createElement('tbody', null, rows.map(row => R.createElement('tr', { key: rowKey(row), ...rowProps(row) },
        columns.map(c => R.createElement('td', { key: c.key, className: c.key }, c.render(row))))))),
  };
});
jest.mock('../src/app/container/dbconnect/style/index.less', () => ({}));
jest.mock('../src/lib/middle', () => ({
  openFileOrDirPath: () => Promise.resolve(mockPicked),
  readNormalFile: file => (mockFiles[file] !== undefined
    ? Promise.resolve(Buffer.from(mockFiles[file])) : Promise.reject(new Error('missing'))),
  readDbxConnections: () => Promise.resolve([]),
  getDbxDefaultFile: () => '',
  getDBeaverDefaultFile: () => '',
  dirname: f => f.replace(/\/[^/]*$/, ''),
  getConnLibraryFile: () => '/data/mypd-connections.json',
  readConnLibrary: () => Promise.resolve(mockLibrary),
  saveConnLibrary: (list) => { mockLibrary = list; return Promise.resolve(list); },
  fileExists: () => true,
  showFileInFolder: jest.fn(),
}));

const entry = (name, dbType, url) => ({
  id: `id-${name}`,
  name,
  dbType,
  properties: { driver_class_name: 'd', url, username: 'root', password: 'pw' },
});
const encrypt = (value) => {
  const cipher = crypto.createCipheriv('aes-128-cbc', 'libcckeylibcckey', 'libcciv libcciv ');
  return Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]).toString('hex').toUpperCase();
};
const ncx = `<?xml version="1.0"?><Connections Ver="1.4">
<Connection ConnectionName="Shop" ConnType="MYSQL" Host="10.0.0.5" Port="3307" UserName="root" Password="${encrypt('x')}"/>
</Connections>`;

const flush = () => new Promise(r => setTimeout(r, 0));
let container;
let onChange;
let realError;
const mount = async () => {
  container = document.createElement('div');
  document.body.appendChild(container);
  onChange = jest.fn();
  act(() => {
    ReactDOM.render(<ImportConn dataSource={base} onChange={onChange}/>, container);
  });
  await flush();
};
const buttons = () => Array.from(container.querySelectorAll('button'));
const button = label => buttons().find(b => b.textContent === label);
const click = el => act(() => {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});
const rows = () => Array.from(container.querySelectorAll('tr'));

beforeEach(() => {
  mockLibrary = [entry('Prod', 'MYSQL', 'jdbc:mysql://prod/'), entry('Docs', 'MONGODB', 'mongodb://h/')];
  mockFiles = {};
  Modal.confirm.mockClear();
  Modal.error.mockClear();
  Message.success.mockClear();
  // React 16.8 warns about state set by a promise outside act; the test flushes it by hand
  realError = console.error;
  console.error = (...args) => (/not wrapped in act/.test(`${args[0]}`) ? undefined : realError(...args));
});
afterEach(() => {
  console.error = realError;
  ReactDOM.unmountComponentAtNode(container);
  container.remove();
});

test('opens on the MyPD connection file and lists its entries, dimming a type the project lacks', async () => {
  await mount();
  expect(container.querySelector('[title="/data/mypd-connections.json"]').textContent)
    .toBe('/data/mypd-connections.json');
  expect(rows().map(r => r.querySelector('.name').textContent)).toEqual(['Prod', 'Docs']);
  expect(rows()[0].querySelector('.url').textContent).toBe('jdbc:mysql://prod/');
  expect(rows()[1].style.opacity).toBe('0.48');
  expect(container.textContent).toContain('明文');
  expect(button('全部併入 MyPD 連線檔')).toBeUndefined();
});

test('picking an entry offers it for import, an unsupported one cannot be picked', async () => {
  await mount();
  click(rows()[1]);
  expect(onChange).toHaveBeenLastCalledWith([]);
  click(rows()[0]);
  expect(onChange).toHaveBeenLastCalledWith([mockLibrary[0]]);
});

test('merging a Navicat file adds its connections once and shows the merged file, a second merge skips them', async () => {
  await mount();
  mockPicked = '/tmp/a.ncx';
  mockFiles[mockPicked] = ncx;
  click(button('選擇 Navicat 連線檔案 (.ncx)'));
  await flush();
  expect(rows().map(r => r.querySelector('.name').textContent)).toEqual(['Shop']);
  click(button('全部併入 MyPD 連線檔'));
  await flush();
  expect(mockLibrary.map(c => c.name)).toEqual(['Prod', 'Docs', 'Shop']);
  expect(mockLibrary[2]).toMatchObject({ dbType: 'MYSQL', properties: { username: 'root', password: 'x' } });
  expect(Message.success).toHaveBeenLastCalledWith({ title: '已併入 1 個連線，跳過 0 個重複的連線' });
  expect(rows().map(r => r.querySelector('.name').textContent)).toEqual(['Prod', 'Docs', 'Shop']);
  click(button('選擇 Navicat 連線檔案 (.ncx)'));
  await flush();
  click(button('全部併入 MyPD 連線檔'));
  await flush();
  expect(mockLibrary).toHaveLength(3);
  expect(Message.success).toHaveBeenLastCalledWith({ title: '已併入 0 個連線，跳過 1 個重複的連線' });
});

test('another MyPD connection file can be read and merged', async () => {
  await mount();
  mockPicked = '/tmp/other.json';
  mockFiles[mockPicked] = JSON.stringify({
    type: 'mypd-connections', version: 1, connections: [entry('Prod', 'MYSQL', 'jdbc:mysql://prod/'), entry('Dev', 'MYSQL', 'jdbc:mysql://dev/')],
  });
  click(button('併入其他 MyPD 連線檔…'));
  await flush();
  click(button('全部併入 MyPD 連線檔'));
  await flush();
  expect(mockLibrary.map(c => c.name)).toEqual(['Prod', 'Docs', 'Dev']);
  expect(Message.success).toHaveBeenLastCalledWith({ title: '已併入 1 個連線，跳過 1 個重複的連線' });
});

test('a file that is not a MyPD connection file is reported and nothing can be merged from it', async () => {
  await mount();
  mockPicked = '/tmp/bad.json';
  mockFiles[mockPicked] = '{"hello": 1}';
  click(button('併入其他 MyPD 連線檔…'));
  await flush();
  expect(container.textContent).toContain('讀取失敗：');
  expect(button('全部併入 MyPD 連線檔')).toBeUndefined();
});

test('deleting an entry asks first and then removes it from the file', async () => {
  await mount();
  click(rows()[0].querySelector('td.remove span'));
  expect(Modal.confirm).toHaveBeenCalledTimes(1);
  expect(mockLibrary).toHaveLength(2);
  Modal.confirm.mock.calls[0][0].onOk();
  await flush();
  expect(mockLibrary.map(c => c.name)).toEqual(['Docs']);
  expect(rows().map(r => r.querySelector('.name').textContent)).toEqual(['Docs']);
});

test('a MyPD connection file picked with the button of another tool is read as what it is', async () => {
  await mount();
  mockPicked = '/tmp/other.json';
  mockFiles[mockPicked] = JSON.stringify({
    type: 'mypd-connections', version: 1, connections: [entry('Dev', 'MYSQL', 'jdbc:mysql://dev/')],
  });
  click(buttons().find(b => /DBeaver/.test(b.textContent)));
  await flush();
  expect(rows()[0].querySelector('.url').textContent).toBe('jdbc:mysql://dev/');
  expect(rows()[0].style.opacity).not.toBe('0.48');
});
