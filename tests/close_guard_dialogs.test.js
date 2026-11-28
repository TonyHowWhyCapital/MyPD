/**
 * @jest-environment jsdom
 */
import React from 'react';
import { act, Simulate } from 'react-dom/test-utils';
import ReactDOM from 'react-dom';
import { Modal, openModal } from '../src/components/modal';
import { openDrawer } from '../src/components/drawer';
import { askToLeave } from '../src/lib/close_guard';
import { useLeaveGuard } from '../src/lib/leave_guard';
import {
  registerUnsaved, resetUnsavedForTest, collectUnsaved, useUnsaved,
} from '../src/lib/unsaved';

jest.mock('components', () => {
  /* eslint-disable global-require */
  const R = require('react');
  const lookup = (id, data) => `${require('lodash').get(require('../src/lang').default.zhTW, id, `MISSING:${id}`)}`
    .replace(/\{(\w+)\}/g, (all, k) => (data && data[k] !== undefined ? data[k] : all));
  /* eslint-enable global-require */
  const FormatMessage = ({ id, data }) => lookup(id, data);
  FormatMessage.string = ({ id, data }) => lookup(id, data);
  const Button = ({ children, onClick, type }) => R.createElement('button', { onClick, 'data-type': type }, children);
  return {
    FormatMessage,
    Button,
    // the real modal imports this module, so it is resolved when called, not when built
    openModal: (...args) => require('../src/components/modal').openModal(...args), // eslint-disable-line global-require
    openDrawer: (...args) => require('../src/components/drawer').openDrawer(...args), // eslint-disable-line global-require
    Modal: { confirm: (...args) => require('../src/components/modal').Modal.confirm(...args) }, // eslint-disable-line global-require
  };
}, { virtual: true });
jest.mock('../src/components/modal/style/index.less', () => ({}));
jest.mock('../src/components/icon/style/index.less', () => ({}));
jest.mock('../src/components/drawer/style/index.less', () => ({}));
jest.mock('../src/lib/middle', () => ({ getUiState: () => undefined, setUiState: () => {} }));
jest.mock('../src/lib/cache', () => ({ getMemoryCache: () => ({ lang: 'zhTW' }) }));

const dialog = () => document.querySelector('.chiner-modal');
const buttons = () => [...document.querySelectorAll('.chiner-modal-footer button')];
const text = el => el.textContent;

const flush = (ms = 5) => new Promise(resolve => setTimeout(resolve, ms));
const press = (label) => {
  const button = buttons().find(b => text(b) === label);
  if (!button) throw new Error(`no button ${label}; there are ${buttons().map(text).join(' / ')}`);
  act(() => { Simulate.click(button); });
};

afterEach(async () => {
  // a question left open by a test must not leak into the next one
  while (dialog() && buttons().length > 0) {
    act(() => { Simulate.keyDown(dialog(), { key: 'Escape' }); });
    await flush(); // eslint-disable-line no-await-in-loop
  }
  document.body.innerHTML = '';
  resetUnsavedForTest();
});

const projectSource = save => registerUnsaved({ probe: () => ({ kind: 'project', save }) });

describe('what counts as an open dialog', () => {
  const open = (params = {}, content = <div>content</div>) => {
    let modal;
    act(() => { modal = openModal(content, { title: 'Settings', ...params }); });
    return modal;
  };
  const shut = (modal) => { act(() => { modal.close(); }); };
  const dialogs = () => collectUnsaved('window').dialogs;

  test('a dialog counts while it is open, named by its title', () => {
    const modal = open();
    expect(dialogs()).toEqual(['Settings']);
    shut(modal);
    expect(dialogs()).toEqual([]);
  });

  test('a title made of an icon and a text is named by the text', () => {
    const modal = open({ title: <span><i />Rename a group</span> });
    expect(dialogs()).toEqual(['Rename a group']);
    shut(modal);
  });

  test('small is not the test: a small form that holds typed input counts', () => {
    const modal = open({ small: true, title: 'Rename' });
    expect(dialogs()).toEqual(['Rename']);
    shut(modal);
  });

  test('closing a dialog with the x or Esc stops it counting', () => {
    open();
    act(() => { Simulate.keyDown(dialog(), { key: 'Escape' }); });
    expect(dialogs()).toEqual([]);
  });

  test('two dialogs count twice, and each leaves on its own', () => {
    const first = open({ title: 'A' });
    const second = open({ title: 'B' });
    expect(dialogs()).toEqual(['A', 'B']);
    shut(first);
    expect(dialogs()).toEqual(['B']);
    shut(second);
  });

  test('message boxes and questions never count', () => {
    act(() => {
      Modal.error({ title: 'e', message: 'm' });
      Modal.success({ title: 's', message: 'm' });
      Modal.info({ title: 'i', message: 'm' });
      Modal.warring({ title: 'w' });
      Modal.confirm({ title: 'c', message: 'm', onOk: () => {} });
      openModal(<div>q</div>, { title: 'plain one', plain: true });
    });
    expect(document.querySelectorAll('.chiner-modal')).toHaveLength(6);
    expect(dialogs()).toEqual([]);
  });

  test('the question of the guard does not count itself', async () => {
    projectSource(jest.fn());
    const answer = askToLeave('quit');
    await flush();
    expect(dialog()).not.toBeNull();
    expect(dialogs()).toEqual([]);
    press('取消');
    await answer;
  });

  test('an open dialog is named in the question, and Cancel leaves it open', async () => {
    const modal = open({ title: 'New domain' });
    const answer = askToLeave('quit');
    await flush();
    const questions = [...document.querySelectorAll('.chiner-modal')];
    const question = questions[questions.length - 1];
    expect(text(question)).toContain('「New domain」視窗裡可能有尚未確定的輸入');
    expect([...question.querySelectorAll('.chiner-modal-footer button')].map(text)).toEqual(['取消', '仍要關閉']);
    act(() => { Simulate.keyDown(question, { key: 'Escape' }); });
    await expect(answer).resolves.toBe(false);
    expect(dialogs()).toEqual(['New domain']);
    shut(modal);
  });

  test('a drawer counts while it is open', () => {
    let drawer;
    act(() => { drawer = openDrawer(<div>content</div>, { title: 'Note', buttons: [] }); });
    expect(dialogs()).toEqual(['Note']);
    act(() => { drawer.close(); });
    expect(dialogs()).toEqual([]);
  });

  test('a drawer that is kept open by beforeClose keeps counting', async () => {
    let drawer;
    act(() => { drawer = openDrawer(<div>content</div>, { title: 'Note', buttons: [], beforeClose: () => new Promise(() => {}) }); });
    act(() => { drawer.close(); });
    expect(dialogs()).toEqual(['Note']);
  });
});

describe('content that speaks for its dialog', () => {
  const Tool = ({ dirty, name }) => {
    useLeaveGuard(dirty, name);
    return <div>tool</div>;
  };
  const Partial = () => {
    useUnsaved(() => ({ kind: 'draft', label: 'one field' }));
    return <div>partial</div>;
  };
  const open = (content) => {
    let modal;
    act(() => { modal = openModal(content, { title: 'Tool window' }); });
    return modal;
  };
  const report = () => collectUnsaved('window');

  test('a clean tool window is not asked about', () => {
    const modal = open(<Tool dirty={false} name='Report' />);
    expect(report()).toMatchObject({ dialogs: [], drafts: [] });
    act(() => { modal.close(); });
  });

  test('a dirty tool window gets one line with its name, not a second one for the window', () => {
    const modal = open(<Tool dirty name='Report' />);
    expect(report()).toMatchObject({ dialogs: [], drafts: ['Report'] });
    act(() => { modal.close(); });
  });

  test('a dirty tool without a name is counted without one', () => {
    const modal = open(<Tool dirty />);
    expect(report()).toMatchObject({ dialogs: [], drafts: [''] });
    act(() => { modal.close(); });
  });

  test('closing the tool window removes its line and its claim', () => {
    const modal = open(<Tool dirty name='Report' />);
    act(() => { modal.close(); });
    expect(report()).toMatchObject({ dialogs: [], drafts: [] });
  });

  test('a tool outside any dialog reports too', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    act(() => { ReactDOM.render(<Tool dirty name='Rules' />, host); });
    expect(report().drafts).toEqual(['Rules']);
    act(() => { ReactDOM.unmountComponentAtNode(host); });
    expect(report().drafts).toEqual([]);
  });

  test('content that covers only part of a dialog is added to the dialog line, not instead of it', () => {
    const modal = open(<Partial />);
    expect(report()).toMatchObject({ dialogs: ['Tool window'], drafts: ['one field'] });
    act(() => { modal.close(); });
  });

  test('a source that sees the latest render, not the first', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    act(() => { ReactDOM.render(<Tool dirty={false} name='Rules' />, host); });
    expect(report().drafts).toEqual([]);
    act(() => { ReactDOM.render(<Tool dirty name='Rules' />, host); });
    expect(report().drafts).toEqual(['Rules']);
    act(() => { ReactDOM.unmountComponentAtNode(host); });
  });
});
