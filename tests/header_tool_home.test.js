/**
 * @jest-environment jsdom
 */
// "Back to home" in the header: the project is closed only when the close guard says go.
import React from 'react';
import ReactDom from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';

jest.mock('components', () => {
  const ReactLib = require('react');
  const GroupIcon = () => null;
  GroupIcon.GroupIconGroup = ({ children }) => ReactLib.createElement('div', null, children);
  return {
    FormatMessage: { string: ({ id }) => id },
    GroupIcon,
    Icon: () => null,
    SearchSuggest: () => null,
  };
}, { virtual: true });

jest.mock('../src/lib/close_guard', () => ({ askToLeave: jest.fn() }));

// eslint-disable-next-line import/first
import HeaderTool from '../src/app/main/HeaderTool';
// eslint-disable-next-line import/first
import { askToLeave } from '../src/lib/close_guard';
// eslint-disable-next-line import/first
import { READING } from '../src/lib/variable';

let dom;

// the answer arrives in a later microtask
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

const mount = (close) => {
  dom = document.createElement('div');
  document.body.appendChild(dom);
  act(() => {
    // read-only keeps the toolbar out of the picture; the home button is the same in both modes
    ReactDom.render(<HeaderTool currentPrefix='x' close={close} dataSource={{}} mode={READING} />, dom);
  });
  return dom.querySelector('.x-head-logo-home');
};

afterEach(() => {
  act(() => { ReactDom.unmountComponentAtNode(dom); });
  dom.remove();
  askToLeave.mockReset();
});

describe('back to home', () => {
  test('asks about leaving the project, and closes it when the answer is go', async () => {
    askToLeave.mockResolvedValue(true);
    const close = jest.fn();
    Simulate.click(mount(close));
    expect(askToLeave).toHaveBeenCalledWith('closeProject');
    await settled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  test('keeps the project open when the answer is stay', async () => {
    askToLeave.mockResolvedValue(false);
    const close = jest.fn();
    Simulate.click(mount(close));
    await settled();
    expect(close).not.toHaveBeenCalled();
  });
});
