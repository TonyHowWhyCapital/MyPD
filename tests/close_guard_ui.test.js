/**
 * @jest-environment jsdom
 */
import React from 'react';
import { act, Simulate } from 'react-dom/test-utils';
import { Modal } from '../src/components/modal';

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
  };
}, { virtual: true });
jest.mock('../src/components/modal/style/index.less', () => ({}));
jest.mock('../src/components/icon/style/index.less', () => ({}));
jest.mock('../src/lib/cache', () => ({ getMemoryCache: () => ({ lang: 'zhTW' }) }));

const dialog = () => document.querySelector('.chiner-modal');
const buttons = () => [...document.querySelectorAll('.chiner-modal-footer button')];
const text = el => el.textContent;

afterEach(() => {
  document.body.innerHTML = '';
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
