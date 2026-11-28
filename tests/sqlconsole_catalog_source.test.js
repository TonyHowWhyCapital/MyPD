/**
 * @jest-environment jsdom
 */
import ReactDOM from 'react-dom';
import { act } from 'react-dom/test-utils';
import { openModal } from 'components';
import { Copy } from '../src/lib/event_tool';
import { refLabel } from '../src/lib/sqlconsole/catalog/model';
import {
  acquire, ask, resetCatalogs, setCalls,
} from '../src/lib/sqlconsole/catalog/store';
import { openSourceDialog } from '../src/app/container/sqlconsole/catalog/SourceDialog';
import { fakeCalls, flush, refOf } from './sqlconsole_catalog_fixtures';

/* eslint-disable global-require */
jest.mock('components', () => require('./sqlconsole_components_fake').componentsMock(),
  { virtual: true });
jest.mock('../src/lib/event_tool', () => ({ Copy: jest.fn() }));
jest.mock('../src/app/container/sqlconsole/catalog/style/index.less', () => ({}));
/* eslint-enable global-require */

// A JVM answers outside act, as React 16.8 cannot await one; that warning is the only one dropped
const { error } = console;
beforeAll(() => {
  jest.spyOn(console, 'error').mockImplementation((...args) => {
    /not wrapped in act/.test(`${args[0]}`) || error(...args);
  });
});
afterAll(() => console.error.mockRestore());

const target = {
  key: 'cat:a', connKey: 'c1', database: '', dialect: 'postgresql', title: { conn: 'a', database: '' },
};
const shell = { projectFile: '', getDataSource: () => ({}), getConfig: () => ({}) };
const proc = refOf('procedure', 'sales', 'close_month');

let fake;
let host;
const open = (object = proc) => {
  const dialog = openSourceDialog(target.key, object, shell);
  const [element, params] = openModal.mock.calls[openModal.mock.calls.length - 1];
  act(() => { ReactDOM.render(element, host); });
  return { dialog, params };
};
const settle = async () => {
  await flush();
  act(() => {});
};
const text = () => host.textContent;
const link = label => Array.from(host.querySelectorAll('a')).find(a => a.textContent === label);
const source = (more = {}) => ({
  text: 'CREATE PROCEDURE close_month AS SELECT 1', origin: 'database', truncated: false, length: 40, ...more,
});

beforeEach(() => {
  resetCatalogs();
  fake = fakeCalls();
  setCalls(fake.calls);
  acquire(target, '');
  host = document.createElement('div');
  document.body.appendChild(host);
  openModal.mockClear();
  Copy.mockClear();
});
afterEach(() => {
  ReactDOM.unmountComponentAtNode(host);
  host.remove();
  resetCatalogs();
});

describe('the definition of an object', () => {
  test('opens in a dialog that nothing can be typed in, titled by the object', () => {
    const { params } = open();
    expect(params.plain).toBe(true);
    expect(params.title).toBe(refLabel(proc));
    expect(params.title).toBe('sales.close_month');
    // a block of its own height: the text must be given what the header leaves
    expect(params.contentStyle.height).toMatch(/^calc\(100% - \d+px\)$/);
  });

  test('shows a loading note with Cancel, then the text with a Copy button', async () => {
    open();
    expect(text()).toContain('正在讀取…取消');
    expect(fake.log.source).toHaveLength(1);
    expect(fake.log.source[0].arg).toEqual(proc);
    fake.log.source[0].resolve(source());
    await settle();
    expect(host.querySelector('.fake-code').textContent).toBe('CREATE PROCEDURE close_month AS SELECT 1');
    act(() => { host.querySelector('button').click(); });
    expect(Copy).toHaveBeenCalledWith('CREATE PROCEDURE close_month AS SELECT 1', '已複製');
  });

  test('says when the text was put together from the catalog and when it was cut', async () => {
    open();
    fake.log.source[0].resolve(source({ origin: 'assembled', truncated: true, length: 5000000 }));
    await settle();
    expect(text()).toContain('根據資料庫的中繼資料組出來的');
    expect(text()).toContain('共 5000000 個字元，只顯示前 40 個');
  });

  test('a failure says why and Retry reads again', async () => {
    open();
    fake.log.source[0].reject({ code: 'DENIED', message: 'no rights' });
    await settle();
    expect(text()).toContain('讀取失敗：no rights重試');
    act(() => { link('重試').click(); });
    await settle();
    expect(fake.log.source).toHaveLength(2);
    fake.log.source[1].resolve(source());
    await settle();
    expect(host.querySelector('.fake-code')).not.toBeNull();
  });

  test('Cancel stops the call and says it was cancelled', async () => {
    open();
    act(() => { link('取消').click(); });
    await settle();
    expect(fake.log.source[0].cancel).toHaveBeenCalled();
    expect(text()).toContain('已取消重試');
  });

  test('closing it while it loads cancels nothing: the answer is there for the next opening', async () => {
    open();
    act(() => { ReactDOM.unmountComponentAtNode(host); });
    expect(fake.log.source[0].cancel).not.toHaveBeenCalled();
    fake.log.source[0].resolve(source());
    await settle();
    open();
    expect(host.querySelector('.fake-code').textContent).toContain('CREATE PROCEDURE');
    expect(fake.log.source).toHaveLength(1);
  });

  test('two objects are two dialogs, read one after the other', async () => {
    open();
    const other = refOf('function', 'sales', 'order_total');
    openSourceDialog(target.key, other, shell);
    expect(fake.log.source).toHaveLength(1);
    fake.log.source[0].resolve(source());
    await settle();
    expect(fake.log.source).toHaveLength(2);
    expect(fake.log.source[1].arg).toEqual(other);
  });

  test('a refresh of the catalog that forgot it makes the open dialog read it again', async () => {
    open();
    fake.log.source[0].resolve(source());
    await settle();
    ask(target.key, { type: 'refreshObject', ref: proc }, shell);
    await settle();
    expect(fake.log.source).toHaveLength(2);
  });

  test('a catalog that went away while the dialog is open says so and does not spin', async () => {
    open();
    // the last tab of that database closed, or the project changed
    act(() => { resetCatalogs(); });
    await settle();
    expect(text()).toContain('資料庫樹已經關閉');
    expect(link('取消')).toBeUndefined();
  });
});
