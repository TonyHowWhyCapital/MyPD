// What the jsdom tests of the database tree put in place of the main process bridge to the
// browser: the sizes the tab's boxes have, the list of the tree counted, and the calls of the
// catalog that answer when a test says so. It imports nothing of the tab, so a mock factory can
// load it. Not a test: jest reads only *.test.js.
/* eslint-disable global-require */

/** The sizes the tab's boxes have; a test changes them and calls what the tab asked to be told. */
export const sizes = { body: { width: 1000, height: 600 }, tree: { width: 240, height: 440 } };
export const resetSizes = () => Object.assign(sizes, {
  body: { width: 1000, height: 600 }, tree: { width: 240, height: 440 },
});
/** The callback each box asked to be called with, by the id it gave. */
export const resizers = {};

export const listenerMock = () => ({
  addDomResize: jest.fn((dom, id, callback) => {
    resizers[id] = callback;
    callback(id.startsWith('sqlconsole-sidebar-') ? sizes.body : sizes.tree);
  }),
  removeDomResize: jest.fn((dom, id) => { delete resizers[id]; }),
});

/** react-window with a list that counts how often it is drawn in `global.mockListRenders`. */
export const reactWindowMock = () => {
  const real = jest.requireActual('react-window');
  const R = require('react');
  const Counted = R.forwardRef((props, ref) => {
    global.mockListRenders += 1;
    return R.createElement(real.FixedSizeList, { ...props, ref });
  });
  return { ...real, FixedSizeList: Counted };
};

/** The calls the store is given in place of read.js, `fake.log` and `fake.calls`, new per test. */
export const fake = {};
