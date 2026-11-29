// What the tests of the result grid's selection share: the grid mounted with five rows and three
// columns, and what a test needs to press on it, look at what is drawn selected and read what was
// copied. Not a test: jest reads only *.test.js.
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import { Host } from './resultgrid_fake';
import { Copy } from '../src/lib/event_tool';

export const columns = [
  { name: 'id', typeName: 'int', jdbcType: 4 },
  { name: 'name', typeName: 'varchar', jdbcType: 12 },
  { name: 'kind', typeName: 'varchar', jdbcType: 12 },
];
// the database's order: ids 3, 1, 2, NULL, 10; sorted by id they are drawn as records 3, 1, 2, 0, 4
export const rows = [
  [3, 'cc', 'x'],
  [1, 'bb', 'y'],
  [2, 'aa', 'x'],
  [null, 'dd', 'y'],
  [10, 'ee', 'x'],
];
export const ROW_MENU = [{ key: 'sql', name: 'SQL', icon: 'x' }];

let container;
/** The element the grid is mounted in. */
export const holder = () => container;
export const mount = (props = {}) => {
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    ReactDOM.render(<Host columns={columns} rows={rows} cut={null} {...props} />, container);
  });
  return container.querySelector('.chiner-resultgrid');
};
export const setPlatform = (value) => {
  Object.defineProperty(window.navigator, 'platform', { value, configurable: true });
};
/** What each test leaves behind: the grid, the copies, the platform. */
export const cleanUp = () => {
  ReactDOM.unmountComponentAtNode(container);
  container.remove();
  Copy.mockClear();
  delete window.navigator.platform;
};
/** Shows the grid again with another key: a new result. */
export const showNewResult = () => act(() => {
  ReactDOM.render(<Host key="next" columns={columns} rows={rows} cut={null} />, container);
});

const heads = () => Array.from(container.querySelectorAll('.chiner-resultgrid-head-cell'));
export const names = () => heads().map(h => h.querySelector('.chiner-resultgrid-head-name').textContent);
export const headOf = name => heads()[names().indexOf(name)];
export const mark = name => headOf(name).querySelector('.chiner-gridview-sort');
export const click = el => act(() => Simulate.click(el));
export const dataTransfer = () => ({ setData: jest.fn(), effectAllowed: '', dropEffect: '' });
export const drag = (from, onto) => {
  const transfer = dataTransfer();
  act(() => Simulate.dragStart(headOf(from), { dataTransfer: transfer }));
  act(() => Simulate.dragOver(headOf(onto), { dataTransfer: transfer }));
  act(() => Simulate.drop(headOf(onto), { dataTransfer: transfer }));
  act(() => Simulate.dragEnd(headOf(from), { dataTransfer: transfer }));
};
export const sortById = () => click(mark('id'));
export const moveIdLast = () => drag('id', 'kind');

// the cells as drawn, line by line and column by column: cell(line, column)
export const lines = () => {
  const found = {};
  container.querySelectorAll('.chiner-resultgrid-cell').forEach((el) => {
    const top = parseInt(el.style.top, 10);
    found[top] = (found[top] || []).concat({ el, left: parseInt(el.style.left, 10) });
  });
  return Object.keys(found).map(Number).sort((a, b) => a - b)
    .map(top => found[top].sort((a, b) => a.left - b.left).map(item => item.el));
};
export const cell = (line, column) => lines()[line][column];
export const number = line => container.querySelectorAll('.chiner-resultgrid-number')[line];
export const corner = () => container.querySelector('.chiner-resultgrid-corner');
// every line with the selected cells in brackets
export const shade = () => lines().map(line => line.map(el => (
  el.className.includes('-cell-on') ? `[${el.textContent}]` : el.textContent)));
// only the cells selected, line by line (a line with none left out)
export const picked = () => shade()
  .map(line => line.filter(text => text.startsWith('[')).map(text => text.slice(1, -1)))
  .filter(line => line.length);
export const lit = () => Array.from(container.querySelectorAll('.chiner-resultgrid-number-on'))
  .map(el => el.textContent);
// the numbers and the headings marked as holding a selected cell
export const near = () => Array.from(container.querySelectorAll('.chiner-resultgrid-number-near'))
  .map(el => el.textContent);
export const nearHeads = () => Array.from(container.querySelectorAll('.chiner-resultgrid-head-cell-near'))
  .map(el => el.querySelector('.chiner-resultgrid-head-name').textContent);
export const ringed = () => Array.from(container.querySelectorAll('.chiner-resultgrid-cell-focus'))
  .map(el => el.textContent);

// the pointer moving onto a place; `buttons` held as the event says them, the left one by default
export const enter = (el, buttons = 1) => act(() => Simulate.mouseEnter(el, { buttons }));
export const release = () => act(() => {
  document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
});
export const rightClick = el => act(() => Simulate.contextMenu(el, { clientX: 5, clientY: 5 }));
// the items of the menu itself, and the children of one of them
export const items = () => Array.from(container.querySelectorAll('.fake-menu > li')).map(li => li.className);
export const childrenOf = key => Array.from(container.querySelectorAll(`.fake-menu .${key} > ul > li`))
  .map(li => li.className);
export const choose = key => act(() => Simulate.click(container.querySelector(`.fake-menu .${key}`)));
export const key = (root, letter, modes = { ctrlKey: true }) => act(() => {
  Simulate.keyDown(root, { key: letter, ...modes });
});
export const copied = () => Copy.mock.calls.map(call => call[0]);
export const line = (...texts) => texts.join('\t');
