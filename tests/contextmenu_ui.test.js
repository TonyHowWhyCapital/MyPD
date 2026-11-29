/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import ContextMenu from '../src/components/contextmenu';

jest.mock('components', () => ({ Icon: () => null }), { virtual: true });
jest.mock('../src/components/contextmenu/style/index.less', () => ({}));

const MENUS = [{ key: 'one', name: 'One', icon: 'x' }, { key: 'two', name: 'Two', icon: 'x' }];

let container;
const open = (props = {}) => {
  container = document.createElement('div');
  document.body.appendChild(container);
  act(() => {
    ReactDOM.render(
      <ContextMenu menus={MENUS} position={{ left: 5, top: 5 }} {...props} />, container,
    );
  });
  return container.firstChild;
};
afterEach(() => {
  ReactDOM.unmountComponentAtNode(container);
  container.remove();
});

describe('D2: the context menu', () => {
  test('opens shown and focused', () => {
    const menu = open();
    expect(menu.className).toBe('chiner-contextmenu-show');
    expect(document.activeElement).toBe(menu);
  });

  test('Escape closes it, and goes no further', () => {
    const outer = jest.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    act(() => {
      ReactDOM.render(<div onKeyDown={outer}>
        <ContextMenu menus={MENUS} position={{ left: 5, top: 5 }} />
      </div>, container);
    });
    const menu = container.querySelector('.chiner-contextmenu-show');
    act(() => Simulate.keyDown(menu, { key: 'Escape' }));
    expect(menu.className).toBe('chiner-contextmenu-hidden');
    expect(outer).not.toHaveBeenCalled();
  });

  test('another key leaves it open and goes on', () => {
    const outer = jest.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    act(() => {
      ReactDOM.render(<div onKeyDown={outer}>
        <ContextMenu menus={MENUS} position={{ left: 5, top: 5 }} />
      </div>, container);
    });
    const menu = container.querySelector('.chiner-contextmenu-show');
    act(() => Simulate.keyDown(menu, { key: 'Enter' }));
    expect(menu.className).toBe('chiner-contextmenu-show');
    expect(outer).toHaveBeenCalledTimes(1);
  });

  test('a blur closes it, as before', () => {
    const menu = open();
    act(() => Simulate.blur(menu));
    expect(menu.className).toBe('chiner-contextmenu-hidden');
  });

  test('an item clicked closes it and is handed on', () => {
    const menuClick = jest.fn();
    const menu = open({ menuClick });
    act(() => Simulate.click(menu.querySelectorAll('li')[1]));
    expect(menu.className).toBe('chiner-contextmenu-hidden');
    expect(menuClick.mock.calls[0][1].key).toBe('two');
  });

  test('a menu with no position or no items stays hidden', () => {
    expect(open({ position: undefined }).className).toBe('chiner-contextmenu-hidden');
    ReactDOM.unmountComponentAtNode(container);
    container.remove();
    expect(open({ menus: [] }).className).toBe('chiner-contextmenu-hidden');
  });
});

describe('U10: an item with children opens them in a nested list', () => {
  const NESTED = [
    { key: 'one', name: 'One', icon: 'x' },
    {
      key: 'sql',
      name: 'SQL',
      icon: 'x',
      children: [{ key: 'a', name: 'A', icon: 'x' }, { key: 'b', name: 'B', icon: 'x' }],
    },
  ];
  const parent = menu => menu.querySelector('.chiner-contextmenu-parent');
  const sub = menu => menu.querySelector('.chiner-contextmenu-sub');
  const rectOf = rect => () => ({
    left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, ...rect,
  });

  test('a menu without children renders the markup it rendered before', () => {
    const menu = open();
    // as the component rendered it before an item could have children
    expect(container.innerHTML).toBe('<div class="chiner-contextmenu-show" '
      + 'style="left: 5px; top: 5px;" tabindex="0"><ul>'
      + '<li><span class="chiner-contextmenu-item"><span>One</span></span></li>'
      + '<li><span class="chiner-contextmenu-item"><span>Two</span></span></li>'
      + '</ul></div>');
    expect(menu.querySelector('.chiner-contextmenu-arrow')).toBeNull();
  });

  test('the item shows an arrow, and its children only once it is hovered or clicked', () => {
    const menu = open({ menus: NESTED });
    expect(parent(menu).querySelector('.chiner-contextmenu-arrow')).not.toBeNull();
    expect(sub(menu)).toBeNull();
    act(() => Simulate.mouseEnter(parent(menu)));
    expect(Array.from(sub(menu).querySelectorAll('li')).map(li => li.textContent)).toEqual(['A', 'B']);
    act(() => Simulate.mouseEnter(menu.querySelector('li')));
    expect(sub(menu)).toBeNull();
    act(() => Simulate.click(parent(menu)));
    expect(sub(menu)).not.toBeNull();
    expect(menu.className).toBe('chiner-contextmenu-show');
  });

  test('a click on a child hands the child on and closes the whole menu', () => {
    const menuClick = jest.fn();
    const menu = open({ menus: NESTED, menuClick });
    act(() => Simulate.mouseEnter(parent(menu)));
    act(() => Simulate.click(sub(menu).querySelectorAll('li')[1]));
    expect(menuClick).toHaveBeenCalledTimes(1);
    expect(menuClick.mock.calls[0][1].key).toBe('b');
    expect(menu.className).toBe('chiner-contextmenu-hidden');
    expect(sub(menu)).toBeNull();
  });

  test('Escape closes everything', () => {
    const menu = open({ menus: NESTED });
    act(() => Simulate.mouseEnter(parent(menu)));
    act(() => Simulate.keyDown(sub(menu).querySelector('li'), { key: 'Escape' }));
    expect(menu.className).toBe('chiner-contextmenu-hidden');
    expect(sub(menu)).toBeNull();
  });

  test('the children open to the right, or to the left where the right has no room', () => {
    const { innerWidth } = window;
    window.innerWidth = 1000;
    const li = jest.spyOn(HTMLLIElement.prototype, 'getBoundingClientRect');
    const ul = jest.spyOn(HTMLUListElement.prototype, 'getBoundingClientRect')
      .mockImplementation(rectOf({ width: 220, height: 60 }));
    try {
      li.mockImplementation(rectOf({ left: 100, right: 300, top: 40, bottom: 64 }));
      let menu = open({ menus: NESTED });
      act(() => Simulate.mouseEnter(parent(menu)));
      expect(sub(menu).className).toBe('chiner-contextmenu-sub');
      ReactDOM.unmountComponentAtNode(container);
      container.remove();
      li.mockImplementation(rectOf({ left: 700, right: 900, top: 40, bottom: 64 }));
      menu = open({ menus: NESTED, position: { left: 700, top: 5 } });
      act(() => Simulate.mouseEnter(parent(menu)));
      expect(sub(menu).className).toBe('chiner-contextmenu-sub chiner-contextmenu-sub-left');
    } finally {
      window.innerWidth = innerWidth;
      [li, ul].forEach(spy => spy.mockRestore());
    }
  });
});
