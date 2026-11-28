/**
 * @jest-environment jsdom
 */
import React from 'react';
import { act, Simulate } from 'react-dom/test-utils';
import ReactDOM from 'react-dom';
import { Modal, openModal } from '../src/components/modal';
import { openDrawer } from '../src/components/drawer';
import { askToLeave, isLeaving, connectCloseGate } from '../src/lib/close_guard';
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

describe('Modal.confirm', () => {
  const open = (extra = {}) => {
    const onOk = jest.fn();
    const onCancel = jest.fn();
    act(() => { Modal.confirm({ title: 'T', message: 'M', onOk, onCancel, ...extra }); });
    return { onOk, onCancel };
  };

  test('Esc calls onCancel once and closes the box', () => {
    const { onOk, onCancel } = open();
    act(() => { Simulate.keyDown(dialog(), { key: 'Escape' }); });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onOk).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  test('the x calls onCancel once and closes the box', () => {
    const { onCancel } = open();
    act(() => { Simulate.click(document.querySelector('.chiner-modal-header-icon')); });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  test('the cancel button still calls onCancel once', () => {
    const { onCancel } = open();
    act(() => { Simulate.click(buttons().find(b => text(b) === '取消')); });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  test('the ok button calls onOk and never onCancel', () => {
    const { onOk, onCancel } = open();
    act(() => { Simulate.click(buttons().find(b => text(b) === '確定')); });
    expect(onOk).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  test('a box without onCancel closes on Esc without error', () => {
    act(() => { Modal.confirm({ title: 'T', message: 'M', onOk: () => {} }); });
    act(() => { Simulate.keyDown(dialog(), { key: 'Escape' }); });
    expect(dialog()).toBeNull();
  });
});

const projectSource = save => registerUnsaved({ probe: () => ({ kind: 'project', save }) });
const draftSource = (label = '') => registerUnsaved({ probe: () => ({ kind: 'draft', label }) });
const labels = () => buttons().map(text);
const primary = () => buttons().filter(b => b.getAttribute('data-type') === 'primary').map(text);
const title = () => text(document.querySelector('.chiner-modal-header-title'));
const body = () => text(document.querySelector('.chiner-modal-content'));

describe('askToLeave', () => {
  test('nothing registered: resolves true and shows nothing', async () => {
    await expect(askToLeave('quit')).resolves.toBe(true);
    expect(dialog()).toBeNull();
    expect(isLeaving()).toBe(false);
  });

  test('a project that can be saved: three buttons, Save is the default, Enter presses it', async () => {
    const save = jest.fn();
    projectSource(save);
    const answer = askToLeave('closeWindow');
    await flush();
    expect(title()).toBe('關閉視窗前要儲存嗎？');
    expect(labels()).toEqual(['儲存', '不儲存', '取消']);
    expect(primary()).toEqual(['儲存']);
    act(() => { Simulate.keyDown(dialog(), { key: 'Enter' }); });
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
    save.mock.calls[0][0](false);
    await expect(answer).resolves.toBe(true);
  });

  test('Save: the user goes on only when the save reports success', async () => {
    const save = jest.fn();
    projectSource(save);
    const first = askToLeave('quit');
    await flush();
    press('儲存');
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(isLeaving()).toBe(true);
    save.mock.calls[0][0](false);
    await expect(first).resolves.toBe(true);
    expect(isLeaving()).toBe(false);

    const second = askToLeave('quit');
    await flush();
    press('儲存');
    await flush();
    save.mock.calls[1][0](true);
    await expect(second).resolves.toBe(false);
    expect(isLeaving()).toBe(false);
  });

  test('a save that reports twice counts once, the first time', async () => {
    const save = jest.fn();
    projectSource(save);
    const answer = askToLeave('quit');
    await flush();
    press('儲存');
    await flush();
    const done = save.mock.calls[0][0];
    done(true);
    done(false);
    await expect(answer).resolves.toBe(false);
  });

  test('a save that throws keeps the user in the app', async () => {
    projectSource(() => { throw new Error('boom'); });
    const answer = askToLeave('quit');
    await flush();
    press('儲存');
    await flush();
    await expect(answer).resolves.toBe(false);
  });

  test("Don't save goes on without saving", async () => {
    const save = jest.fn();
    projectSource(save);
    const answer = askToLeave('quit');
    await flush();
    press('不儲存');
    await expect(answer).resolves.toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  test.each([
    ['the Cancel button', () => press('取消')],
    ['Esc', () => act(() => { Simulate.keyDown(dialog(), { key: 'Escape' }); })],
    ['the x', () => act(() => { Simulate.click(document.querySelector('.chiner-modal-header-icon')); })],
  ])('%s stays, and nothing is saved', async (name, act1) => {
    const save = jest.fn();
    projectSource(save);
    const answer = askToLeave('quit');
    await flush();
    act1();
    await expect(answer).resolves.toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  test('a project and a draft: one question, Cancel is the default, the draft is named', async () => {
    const save = jest.fn();
    projectSource(save);
    draftSource('報表');
    const answer = askToLeave('quit');
    await flush();
    expect(document.querySelectorAll('.chiner-modal')).toHaveLength(1);
    expect(labels()).toEqual(['儲存並關閉', '不儲存並關閉', '取消']);
    expect(primary()).toEqual(['取消']);
    expect(body()).toContain('「報表」有尚未儲存的內容');
    act(() => { Simulate.keyDown(dialog(), { key: 'Enter' }); });
    await expect(answer).resolves.toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  test('a project and a draft: Save and close saves, then goes on', async () => {
    const save = jest.fn();
    projectSource(save);
    draftSource('報表');
    const answer = askToLeave('quit');
    await flush();
    press('儲存並關閉');
    await flush();
    save.mock.calls[0][0](false);
    await expect(answer).resolves.toBe(true);
  });

  test('losses only: Cancel is the default and the other button goes on anyway', async () => {
    draftSource('報表');
    registerUnsaved({ probe: () => ({ kind: 'running', label: '' }) });
    const answer = askToLeave('closeWindow');
    await flush();
    expect(title()).toBe('確定要關閉視窗嗎？');
    expect(labels()).toEqual(['取消', '仍要關閉']);
    expect(primary()).toEqual(['取消']);
    expect(body()).toContain('「報表」有尚未儲存的內容');
    expect(body()).toContain('1 項工作正在執行，關閉後會中斷');
    press('仍要關閉');
    await expect(answer).resolves.toBe(true);
  });

  test('leaving the project uses the word leave', async () => {
    draftSource('報表');
    const answer = askToLeave('closeProject');
    await flush();
    expect(title()).toBe('確定要離開專案嗎？');
    expect(labels()).toEqual(['取消', '仍要離開']);
    press('取消');
    await expect(answer).resolves.toBe(false);
  });

  test('a probe is told what is leaving', async () => {
    const seen = [];
    registerUnsaved({ probe: (leaving) => { seen.push(leaving); return null; } });
    await askToLeave('closeProject');
    await askToLeave('quit');
    await askToLeave('closeWindow');
    expect(seen).toEqual(['project', 'window', 'window']);
  });

  test('a second call while a question is open returns that question and adds no dialog', async () => {
    projectSource(jest.fn());
    const first = askToLeave('closeProject');
    await flush();
    const second = askToLeave('quit');
    await flush();
    expect(second).toBe(first);
    expect(document.querySelectorAll('.chiner-modal')).toHaveLength(1);
    expect(title()).toBe('離開專案前要儲存嗎？');
    press('取消');
    await expect(second).resolves.toBe(false);
  });

  test('the focused input is blurred before anybody is asked, so a commit-on-blur field reaches its owner', async () => {
    let committed = false;
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.addEventListener('blur', () => { committed = true; });
    input.focus();
    registerUnsaved({ probe: () => (committed ? { kind: 'draft', label: '詞彙' } : null) });
    const answer = askToLeave('quit');
    await flush();
    expect(body()).toContain('「詞彙」');
    press('取消');
    await expect(answer).resolves.toBe(false);
  });

  test('settle runs before the probe', async () => {
    let pushed = false;
    registerUnsaved({
      settle: () => { pushed = true; },
      probe: () => (pushed ? { kind: 'draft', label: '產生器' } : null),
    });
    const answer = askToLeave('quit');
    await flush();
    expect(body()).toContain('「產生器」');
    press('取消');
    await answer;
  });

  test('a probe that throws still asks', async () => {
    registerUnsaved({ probe: () => { throw new Error('bug'); } });
    const answer = askToLeave('quit');
    await flush();
    expect(labels()).toEqual(['取消', '仍要關閉']);
    press('取消');
    await expect(answer).resolves.toBe(false);
  });

  test('the PDM notice of a save, dismissed with Esc, stays in the app', async () => {
    projectSource((done) => {
      Modal.confirm({
        title: 'PDM', message: 'only tables are written', onOk: () => done(false), onCancel: () => done(true),
      });
    });
    const answer = askToLeave('quit');
    await flush();
    press('儲存');
    await flush();
    act(() => { Simulate.keyDown(dialog(), { key: 'Escape' }); });
    await expect(answer).resolves.toBe(false);
  });
});

describe('a write in flight', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  // The poll arms its next timer in a promise callback, so time moves in small steps and the
  // promise queue is drained between them.
  const advance = async (ms) => {
    for (let passed = 0; passed < ms; passed += 25) {
      jest.advanceTimersByTime(25);
      for (let i = 0; i < 10; i += 1) await Promise.resolve(); // eslint-disable-line no-await-in-loop
    }
  };

  test('is waited for: a save that ends within a second and a half leaves nothing to ask', async () => {
    let writing = true;
    registerUnsaved({ probe: () => (writing ? { kind: 'running', blocksSave: true } : null) });
    const answer = askToLeave('quit');
    await advance(0);
    await advance(700);
    expect(dialog()).toBeNull();
    writing = false;
    await advance(200);
    await expect(answer).resolves.toBe(true);
    expect(dialog()).toBeNull();
  });

  test('the project is looked at again after the wait', async () => {
    let writing = true;
    registerUnsaved({ probe: () => (writing ? { kind: 'running', blocksSave: true } : null) });
    registerUnsaved({ probe: () => (writing ? { kind: 'project', save: () => {} } : null) });
    const answer = askToLeave('quit');
    await advance(500);
    writing = false;
    await advance(200);
    await expect(answer).resolves.toBe(true);
  });

  test('one that outlasts the wait is a question without a save, with the project as a line', async () => {
    registerUnsaved({ probe: () => ({ kind: 'running', blocksSave: true }) });
    projectSource(jest.fn());
    const answer = askToLeave('quit');
    await advance(0);
    await advance(1400);
    expect(dialog()).toBeNull();
    await advance(200);
    expect(labels()).toEqual(['取消', '仍要關閉']);
    expect(body()).toContain('專案的修改（正在寫入，現在無法儲存）');
    expect(body()).toContain('1 項工作正在執行');
    expect(dialog().style.zIndex).toBe('1001');
    act(() => { Simulate.keyDown(dialog(), { key: 'Escape' }); });
    await advance(0);
    await expect(answer).resolves.toBe(false);
  });
});

const fakeIpc = () => {
  const handlers = {};
  const sent = [];
  return {
    handlers,
    sent,
    on: (channel, handler) => { handlers[channel] = (handlers[channel] || []).concat(handler); },
    send: (channel, payload) => sent.push([channel, payload]),
    emit: (channel, payload) => (handlers[channel] || []).forEach(h => h({}, payload)),
  };
};

describe('connectCloseGate', () => {
  test('sends the hello with the texts of the box, in the language of the page', () => {
    const ipc = fakeIpc();
    connectCloseGate(ipc);
    expect(ipc.sent).toEqual([['close-gate:hello', {
      texts: {
        title: 'MyPD', message: 'MyPD 沒有回應，無法詢問是否儲存。現在關閉會遺失尚未儲存的內容。', wait: '等待', force: '強制關閉',
      },
    }]]);
  });

  test('a second call sends the hello again and adds no listeners', () => {
    const ipc = fakeIpc();
    connectCloseGate(ipc);
    connectCloseGate(ipc);
    expect(ipc.sent.map(m => m[0])).toEqual(['close-gate:hello', 'close-gate:hello']);
    expect(ipc.handlers['close-gate:query']).toHaveLength(1);
    expect(ipc.handlers['close-gate:ping']).toHaveLength(1);
  });

  test('without ipc (the web build) it does nothing', () => {
    expect(() => connectCloseGate(null)).not.toThrow();
  });

  test('a query is acknowledged at once, then answered with the same id', async () => {
    const ipc = fakeIpc();
    connectCloseGate(ipc);
    projectSource(jest.fn());
    ipc.emit('close-gate:query', { id: 7, intent: 'quit' });
    expect(ipc.sent.slice(1)).toEqual([['close-gate:alive', { id: 7 }]]);
    await flush();
    expect(title()).toBe('退出前要儲存嗎？');
    press('取消');
    await flush();
    expect(ipc.sent.slice(1)).toEqual([['close-gate:alive', { id: 7 }], ['close-gate:answer', { id: 7, go: false }]]);
  });

  test('a close is asked in the words of closing the window', async () => {
    const ipc = fakeIpc();
    connectCloseGate(ipc);
    projectSource(jest.fn());
    ipc.emit('close-gate:query', { id: 1, intent: 'close' });
    await flush();
    expect(title()).toBe('關閉視窗前要儲存嗎？');
    press('不儲存');
    await flush();
    expect(ipc.sent.pop()).toEqual(['close-gate:answer', { id: 1, go: true }]);
  });

  test('with nothing to lose the answer is go, and nothing is shown', async () => {
    const ipc = fakeIpc();
    connectCloseGate(ipc);
    ipc.emit('close-gate:query', { id: 3, intent: 'quit' });
    await flush();
    expect(dialog()).toBeNull();
    expect(ipc.sent.pop()).toEqual(['close-gate:answer', { id: 3, go: true }]);
  });

  test('a ping is acknowledged while a question is open, and opens no second one', async () => {
    const ipc = fakeIpc();
    connectCloseGate(ipc);
    projectSource(jest.fn());
    ipc.emit('close-gate:query', { id: 1, intent: 'quit' });
    await flush();
    ipc.emit('close-gate:ping', { id: 2, intent: 'quit' });
    expect(ipc.sent.pop()).toEqual(['close-gate:alive', { id: 2 }]);
    expect(document.querySelectorAll('.chiner-modal')).toHaveLength(1);
    press('取消');
    await flush();
  });
});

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
