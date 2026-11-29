// What the jsdom tests of the query tab put in place of `components` (a webpack alias that jest
// cannot resolve) and of the main process bridge. A test file mocks with
//   jest.mock('components', () => require('./sqlconsole_components_fake').componentsMock(),
//     { virtual: true });
// This file imports nothing from `components`, so the mock can load it. Not a test: jest reads
// only *.test.js.
/* eslint-disable global-require */
const R = require('react');

// as FormatMessage.string: a text that is missing is the defaultMessage it was asked with (some
// callers ask with '' to learn whether a text exists). Asked without one, the id shows as MISSING
const lookup = (id, data, fallback = `MISSING:${id}`) => `${
  require('lodash').get(require('../src/lang').default.zhTW, id, fallback)}`
  .replace(/\{(\w+)\}/g, (all, k) => (data && data[k] !== undefined ? data[k] : all));

// a stand-in for ace: text, a selection of offsets, and what the tab does to it
const makeAce = () => {
  const state = {
    text: '',
    selection: null,
    annotations: [],
    markers: [],
    commands: {},
    id: 0,
    operations: [],
    cursor: null,
  };
  const position = (i) => {
    const before = state.text.slice(0, i);
    return { row: (before.match(/\n/g) || []).length, column: i - (before.lastIndexOf('\n') + 1) };
  };
  const index = ({ row, column }) => state.text.split('\n').slice(0, row)
    .reduce((n, l) => n + l.length + 1, 0) + column;
  const range = (from, to) => ({
    start: position(from),
    end: position(to),
    clone: () => range(from, to),
    setStart(row, column) { this.start = { row, column }; },
    setEnd(row, column) { this.end = { row, column }; },
  });
  return {
    state,
    getValue: () => state.text,
    inMultiSelectMode: false,
    selection: {
      moveToPosition: (pos) => { state.cursor = index(pos); },
      isEmpty: () => !state.selection || state.selection.start === state.selection.end,
      setSelectionRange: (r) => { state.selection = { start: index(r.start), end: index(r.end) }; },
    },
    getSelectionRange: () => {
      const at = state.cursor === null ? state.text.length : state.cursor;
      return state.selection ? range(state.selection.start, state.selection.end) : range(at, at);
    },
    session: {
      getTextRange: r => state.text.slice(index(r.start), index(r.end)),
      getLine: row => state.text.split('\n')[row] || '',
      doc: { positionToIndex: index, indexToPosition: position },
      markUndoGroup: () => state.operations.push('mark'),
      // the change event of ace follows a replacement, and the tab's draft follows the event
      replace: (r, text) => {
        state.text = state.text.slice(0, index(r.start)) + text + state.text.slice(index(r.end));
        state.change({ target: { value: state.text } });
      },
      setAnnotations: (a) => { state.annotations = a; },
      clearAnnotations: () => { state.annotations = []; },
      addMarker: (r, cls, type) => {
        state.id += 1;
        state.markers.push({ id: state.id, r, cls, type });
        return state.id;
      },
      removeMarker: (id) => { state.markers = state.markers.filter(m => m.id !== id); },
    },
    commands: { addCommand: (c) => { state.commands[c.name] = c; } },
    on: jest.fn(),
    container: global.document.createElement('div'),
    getCursorPosition: () => position(state.cursor === null ? state.text.length : state.cursor),
    getReadOnly: () => !!state.readOnly,
    startOperation: ({ command }) => state.operations.push(`start ${command.name}`),
    endOperation: () => state.operations.push('end'),
    resize: jest.fn(),
    focus: jest.fn(),
    scrollToLine: jest.fn(),
    // what the user does
    select: (from, to) => { state.selection = { start: from, end: to }; },
    type: (text) => {
      state.text = text;
      state.cursor = null;
      state.selection = null;
      state.change({ target: { value: text } });
    },
  };
};

/**
 * The module `components` as the tab's tests see it. `__editors` lists the ace stand-ins in the
 * order they were made.
 */
export const componentsMock = () => {
  const editors = [];
  const Select = ({ children, value, onChange }) => R.createElement('select', {
    value, onChange, readOnly: true,
  }, children);
  Select.Option = ({ value, children }) => R.createElement('option', { value }, children);
  const CodeEditor = ({ value, onChange, onLoad }) => {
    const ace = R.useMemo(() => {
      const made = makeAce();
      made.state.text = value;
      editors.push(made);
      return made;
    }, []);
    ace.state.change = onChange;
    R.useEffect(() => { onLoad(ace); }, []);
    return R.createElement('div', { className: 'fake-ace' });
  };
  return {
    FormatMessage: { string: ({ id, data, defaultMessage }) => lookup(id, data, defaultMessage) },
    Button: ({ children, onClick, disable }) => R.createElement('button', {
      className: 'btn', disabled: !!disable, onClick: e => !disable && onClick && onClick(e),
    }, children),
    Icon: ({
      type, className, title, onClick,
    }) => R.createElement('i', {
      className: `icon ${type} ${className || ''}`.trim(), title, onClick,
    }),
    Select,
    CodeEditor,
    CodeHighlight: ({ data }) => R.createElement('pre', { className: 'fake-code' }, data),
    // the menu is there while it has a position and items, as the real one is shown; an item's
    // children are in a list inside it, always shown, and only they act
    ContextMenu: ({ menus, position, menuClick }) => {
      const item = m => R.createElement('li', {
        key: m.key,
        className: m.key,
        style: m.style,
        onClick: (e) => {
          e.stopPropagation();
          !m.children && menuClick(e, m);
        },
      }, `${m.icon}|${m.name}`,
      m.children ? R.createElement('ul', { className: 'fake-sub' }, m.children.map(item)) : null);
      return position && (position.left || position.top)
        ? R.createElement('ul', { className: 'fake-menu' }, menus.map(item)) : null;
    },
    openModal: jest.fn(() => ({ close: jest.fn() })),
    Download: jest.fn(),
    Message: { success: jest.fn(), warring: jest.fn(), error: jest.fn() },
    __editors: editors,
  };
};

/** The bridge to the main process: no ui_state on disk, no databases. */
export const middleMock = () => ({
  getUiState: jest.fn((key, fallback) => fallback),
  setUiState: jest.fn(),
  listDatabases: jest.fn(() => Promise.resolve([])),
  userDataDir: jest.fn(),
});

/** The result grid as one line of text: its columns, how many rows, and where it was cut. */
export const gridMock = () => ({ columns, rows, cut }) => R.createElement(
  'div', { className: 'fake-grid' }, `grid:${columns.map(c => c.name).join(',')}:${rows.length}:${cut}`);

/**
 * The bars of the tab, which a test drags by calling what the tab gave them: `splitters.x` and
 * `splitters.y`, each {onSize, min, keep}. clampSize is the real one.
 */
export const splitters = {};
export const splitterMock = () => {
  const Bar = ({
    axis, onSize, min, keep,
  }) => {
    splitters[axis] = { onSize, min, keep };
    return R.createElement('div', { className: `fake-bar fake-bar-${axis}` });
  };
  return {
    __esModule: true,
    default: Bar,
    clampSize: jest.requireActual('../src/components/splitter').clampSize,
  };
};
