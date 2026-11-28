/**
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOM from 'react-dom';
import { act } from 'react-dom/test-utils';
import useProject from '../src/app/container/tools/testdata/generate/useProject';
import { resetUnsavedForTest, useUnsaved, settleUnsaved } from '../src/lib/unsaved';

jest.mock('components', () => ({ FormatMessage: { string: () => '' } }), { virtual: true });
jest.mock('../src/lib/middle', () => ({ getUiState: () => undefined, setUiState: () => {} }));

// The window of the test data generator, as far as the close guard sees it: it keeps the
// project edits it makes for 300 ms before it hands them to the app.
let api;
const Window = ({ dataSource, updateDataSource }) => {
  const project = useProject({ dataSource, getDataSource: () => dataSource, updateDataSource });
  api = project;
  useUnsaved(() => null, project.flush);
  return null;
};

let host;
beforeEach(() => {
  jest.useFakeTimers();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  act(() => { ReactDOM.unmountComponentAtNode(host); });
  resetUnsavedForTest();
  jest.useRealTimers();
});

describe('the project edits the test data window has not handed over yet', () => {
  const edited = { entities: [], profile: { edited: true } };

  test('reach the app at once when the close guard settles, not 300 ms later', () => {
    const updateDataSource = jest.fn();
    act(() => { ReactDOM.render(<Window dataSource={{ entities: [] }} updateDataSource={updateDataSource} />, host); });
    act(() => { api.update(edited); });
    expect(updateDataSource).not.toHaveBeenCalled();
    settleUnsaved();
    expect(updateDataSource).toHaveBeenCalledTimes(1);
    expect(updateDataSource).toHaveBeenCalledWith(edited);
    act(() => { jest.advanceTimersByTime(1000); });
    expect(updateDataSource).toHaveBeenCalledTimes(1);
  });

  test('settling with nothing waiting hands over nothing', () => {
    const updateDataSource = jest.fn();
    act(() => { ReactDOM.render(<Window dataSource={{ entities: [] }} updateDataSource={updateDataSource} />, host); });
    settleUnsaved();
    expect(updateDataSource).not.toHaveBeenCalled();
  });
});
