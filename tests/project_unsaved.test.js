import fs from 'fs';
import os from 'os';
import path from 'path';
import { sameSaved, projectUnsaved } from '../src/lib/project_unsaved';
import { validateNeedSave, updateAllData } from '../src/lib/datasource_util';

jest.mock('components', () => ({ FormatMessage: { string: () => '' } }), { virtual: true });
jest.mock('../src/lib/datasource_util', () => ({
  validateNeedSave: jest.fn(),
  updateAllData: jest.fn(),
}));

const project = () => ({
  name: 'Shop',
  createdTime: '2026-1-1 10:00:00',
  updatedTime: '2026-1-2 10:00:00',
  version: '1.0.0',
  entities: [{ id: 'e1', defKey: 'ORDERS', fields: [{ id: 'f1', defKey: 'ID' }, { id: 'f2', defKey: 'NAME' }] }],
});

describe('sameSaved', () => {
  test('equal projects are the same', () => {
    expect(sameSaved(project(), project())).toBe(true);
  });

  test('a difference in updatedTime or version alone is the same', () => {
    expect(sameSaved({ ...project(), updatedTime: 'later', version: '9.9.9' }, project())).toBe(true);
  });

  test('a difference in createdTime, name or any nested field is not', () => {
    expect(sameSaved({ ...project(), createdTime: 'other' }, project())).toBe(false);
    expect(sameSaved({ ...project(), name: 'Other' }, project())).toBe(false);
    const nested = project();
    nested.entities[0].fields[1].defKey = 'TITLE';
    expect(sameSaved(nested, project())).toBe(false);
  });

  test('a stamp deeper than the top level is not ignored', () => {
    const deep = project();
    deep.entities[0].updatedTime = 'x';
    expect(sameSaved(deep, project())).toBe(false);
  });

  test('key order does not matter, at any depth', () => {
    const onDisk = project();
    const shuffled = {
      entities: [{ fields: [{ defKey: 'ID', id: 'f1' }, { defKey: 'NAME', id: 'f2' }], defKey: 'ORDERS', id: 'e1' }],
      version: '1.0.0',
      updatedTime: '2026-1-2 10:00:00',
      createdTime: '2026-1-1 10:00:00',
      name: 'Shop',
    };
    expect(sameSaved(shuffled, onDisk)).toBe(true);
  });

  test('a member that is undefined equals a missing member, since it would not be written', () => {
    const withUndefined = project();
    withUndefined.entities[0].remark = undefined;
    withUndefined.extra = undefined;
    expect(sameSaved(withUndefined, project())).toBe(true);
  });

  test('array order matters', () => {
    const swapped = project();
    swapped.entities[0].fields.reverse();
    expect(sameSaved(swapped, project())).toBe(false);
  });

  test('a project that cannot be turned into JSON throws, so the caller can ask', () => {
    const circular = project();
    circular.self = circular;
    expect(() => sameSaved(circular, project())).toThrow();
  });
});

describe('what Save writes is what sameSaved compares', () => {
  const worker = () => {
    const posted = [];
    global.onmessage = null;
    global.postMessage = (result) => { posted.push(result); };
    jest.isolateModules(() => { require('../src/lib/worker'); }); // eslint-disable-line global-require
    return {
      serialize: (data, closeSpace) => {
        global.onmessage({ data: { fuc: 'json2string', params: [data, closeSpace], isExe: true } });
        return posted.pop();
      },
    };
  };

  test.each([[false], [true]])('the worker serializer, compact=%s, writes a project that reads back the same', (compact) => {
    const written = { ...project(), nothing: undefined, note: '備註 "quoted" \n line' };
    const text = worker().serialize(written, compact);
    expect(typeof text).toBe('string');
    expect(text.includes('\n  ')).toBe(!compact);
    expect(sameSaved(written, JSON.parse(text.replace(/^﻿/, '')))).toBe(true);
  });
});

describe('projectUnsaved: false only when nothing can be lost', () => {
  let dir;
  let file;
  const readText = jest.fn();
  const write = (data, name = 'p.pdma.json') => {
    file = path.join(dir, name);
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
    return file;
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'project-unsaved-'));
    validateNeedSave.mockReset().mockReturnValue(true);
    updateAllData.mockReset().mockImplementation(dataSource => ({ dataSource, result: { status: true } }));
    readText.mockReset();
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('untouched (validateNeedSave false): false, and the file is not read', () => {
    validateNeedSave.mockReturnValue(false);
    expect(projectUnsaved({ dataSource: project(), info: '/x/p.json' }, { readText })).toBe(false);
    expect(readText).not.toHaveBeenCalled();
    expect(updateAllData).not.toHaveBeenCalled();
  });

  test('touched, and the merged project equals the file: false (new project, after auto-save, edit undone)', () => {
    const info = write(project());
    expect(projectUnsaved({ dataSource: { ...project(), updatedTime: 'newer' }, info })).toBe(false);
  });

  test('the merged project, not the redux one, is compared with the file', () => {
    const info = write(project());
    const merged = project();
    merged.entities[0].defKey = 'EDITED_IN_A_TAB';
    updateAllData.mockReturnValue({ dataSource: merged, result: { status: true } });
    expect(projectUnsaved({ dataSource: project(), info })).toBe(true);
  });

  test('touched, one field differs from the file: true', () => {
    const info = write(project());
    const edited = project();
    edited.entities[0].fields[0].defKey = 'ID2';
    expect(projectUnsaved({ dataSource: edited, info })).toBe(true);
  });

  test('touched, the file was changed by somebody else: true', () => {
    const info = write({ ...project(), name: 'Changed elsewhere' });
    expect(projectUnsaved({ dataSource: project(), info })).toBe(true);
  });

  test('touched, updateAllData refuses the merge: true', () => {
    const info = write(project());
    updateAllData.mockReturnValue({ result: { status: false, message: 'blank table code' } });
    expect(projectUnsaved({ dataSource: project(), info })).toBe(true);
  });

  test('touched, updateAllData throws: true', () => {
    const info = write(project());
    updateAllData.mockImplementation(() => { throw new Error('boom'); });
    expect(projectUnsaved({ dataSource: project(), info })).toBe(true);
  });

  test('touched, the file is missing: true', () => {
    expect(projectUnsaved({ dataSource: project(), info: path.join(dir, 'gone.json') })).toBe(true);
  });

  test('touched, the file is not JSON: true', () => {
    file = path.join(dir, 'bad.json');
    fs.writeFileSync(file, '{ this is not json');
    expect(projectUnsaved({ dataSource: project(), info: file })).toBe(true);
  });

  test('touched, reading throws: true', () => {
    readText.mockImplementation(() => { throw new Error('EACCES'); });
    expect(projectUnsaved({ dataSource: project(), info: '/x/p.json' }, { readText })).toBe(true);
  });

  test('touched, no file yet (info empty): true, and the file is not read', () => {
    expect(projectUnsaved({ dataSource: project(), info: '' }, { readText })).toBe(true);
    expect(projectUnsaved({ dataSource: project(), info: undefined }, { readText })).toBe(true);
    expect(readText).not.toHaveBeenCalled();
  });

  test('touched, a .pdm file: true, and the file is not read', () => {
    expect(projectUnsaved({ dataSource: project(), info: '/x/model.PDM' }, { readText })).toBe(true);
    expect(readText).not.toHaveBeenCalled();
  });

  test('a file with a byte order mark is read like one without', () => {
    file = path.join(dir, 'bom.json');
    fs.writeFileSync(file, `﻿${JSON.stringify(project(), null, 2)}`);
    expect(projectUnsaved({ dataSource: project(), info: file })).toBe(false);
  });

  test('a path without the .json suffix reads the file Save would write', () => {
    const info = write(project(), 'p.pdma.json').replace(/\.json$/, '');
    expect(projectUnsaved({ dataSource: project(), info })).toBe(false);
  });
});
