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
