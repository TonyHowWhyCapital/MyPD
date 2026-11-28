// What the jsdom tests of the database tree share: one outline, the moves of a person on the
// tree, and the hooks every file needs. A test file names the modules to mock in its own head
// (components, middle, listener, run, ...), then calls `harnessCatalog()` once at its top level.
// Not a test: jest reads only *.test.js.
import { act, Simulate } from 'react-dom/test-utils';
import { Message } from 'components';
import { Copy } from '../src/lib/event_tool';
import { getUiState, setUiState } from '../src/lib/middle';
import { schemaKey } from '../src/lib/sqlconsole/catalog/model';
import { setCalls } from '../src/lib/sqlconsole/catalog/store';
import { harness, mount, tab } from './sqlconsole_ui_fake';
import { fake, resetSizes } from './sqlconsole_catalog_mocks';
import {
  contentsOf, fakeCalls, flush, outlineOf, table, viewObject,
} from './sqlconsole_catalog_fixtures';

/** The hooks: the tab's own, calls that answer when told, no stored layout, sizes as at first. */
export const harnessCatalog = () => {
  harness();
  // A JVM answers outside act, as React 16.8 cannot await one; that warning is the only one dropped
  const { error } = console;
  beforeAll(() => {
    jest.spyOn(console, 'error').mockImplementation((...args) => {
      /not wrapped in act/.test(`${args[0]}`) || error(...args);
    });
  });
  afterAll(() => console.error.mockRestore());
  beforeEach(() => {
    Object.assign(fake, fakeCalls());
    setCalls(fake.calls);
    getUiState.mockImplementation((key, fallback) => fallback);
    setUiState.mockClear();
    resetSizes();
    global.mockListRenders = 0;
    Copy.mockClear();
    Message.warring.mockClear();
  });
};

export const outline = outlineOf({ dialect: 'mysql', schemas: null, database: 'sales' });
export const orders = table(null, 'orders', 'rows of orders');
export const items = table(null, 'order_items');
export const answer = (more = {}, names = [orders, items]) => ({
  outline,
  contents: new Map([[schemaKey(null), contentsOf([
    ['table', names],
    ['view', [viewObject(null, 'v_totals')]],
  ], more)]]),
});
export const columns = [
  {
    name: 'id', type: 'int', nullable: false, key: 'primary', comment: '',
  },
  {
    name: 'note', type: 'varchar(40)', nullable: true, key: null, comment: '',
  },
];

export const settle = async () => {
  await flush();
  act(() => {});
};
// resolves a call outside of act, as a JVM does, then lets React catch up
export const answerWith = async (log, index, value) => {
  log[index].resolve(value);
  await settle();
};
export const rowsOf = () => Array.from(tab.container.querySelectorAll('.chiner-sqlconsole-catalog-row'));
export const labels = () => rowsOf().map(r => r.textContent);
export const rowOf = label => rowsOf().find(r => r.textContent.startsWith(label));
export const dbl = row => act(() => { Simulate.doubleClick(row); });
// the caret opens or closes a row whatever a double click does with it
export const caret = row => act(() => {
  Simulate.click(row.querySelector('.chiner-sqlconsole-catalog-caret'));
});
export const sidebar = () => tab.container.querySelector('.chiner-sqlconsole-catalog');
export const linkOf = text => Array.from(tab.container.querySelectorAll('.chiner-sqlconsole-catalog-note-link'))
  .find(a => a.textContent === text);

export const loaded = async (more, names) => {
  const ace = mount();
  await settle();
  await answerWith(fake.log.outline, 0, answer(more, names));
  return ace;
};
