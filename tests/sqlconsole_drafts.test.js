import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  draftDir, draftToOpen, emptyDraft, openDrafts, memoryDraftsHeld,
} from '../src/lib/sqlconsole/drafts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mypd-sql-drafts-'));
afterAll(() => fs.rmdirSync(root, { recursive: true }));

const userData = path.join(root, 'userData');
const draft = (id, text, more = {}) => ({
  id, text, connKey: 'conn-a', database: 'sales', maxRows: 100, ...more,
});
let projects = 0;
const freshDir = () => {
  projects += 1;
  return draftDir(userData, path.join(root, `project${projects}.pdma.json`));
};

describe('where the drafts of a project are', () => {
  test('under the user data directory, named after the project file', () => {
    const dir = draftDir(userData, path.join(root, 'shop', 'Orders 2026.pdma.json'));
    expect(path.dirname(dir)).toBe(path.join(userData, 'sql_drafts'));
    expect(path.basename(dir)).toMatch(/^Orders_2026_pdma-[0-9a-f]{8}$/);
  });

  test('two projects of one name in different folders do not share them', () => {
    const one = draftDir(userData, path.join(root, 'a', 'model.pdma.json'));
    const other = draftDir(userData, path.join(root, 'b', 'model.pdma.json'));
    expect(one).not.toBe(other);
    expect(draftDir(userData, `${root}${path.sep}b${path.sep}..${path.sep}a${path.sep}model.pdma.json`)).toBe(one);
  });

  test('a project that has no file yet has no directory', () => {
    expect(draftDir(userData, '')).toBe('');
    expect(draftDir(userData, null)).toBe('');
  });
});

describe('drafts of a project with a file', () => {
  test('what was written is read back, by another reader too', () => {
    const dir = freshDir();
    openDrafts(dir).write(draft('1', 'SELECT 1;\n-- 臺北'));
    expect(openDrafts(dir).read('1')).toEqual(draft('1', 'SELECT 1;\n-- 臺北'));
    expect(openDrafts(dir).ids()).toEqual(['1']);
  });

  test('each draft has its own file, readable by the owner only', () => {
    const dir = freshDir();
    const store = openDrafts(dir);
    store.write(draft('2', 'SELECT 2'));
    store.write(draft('10', 'SELECT 10'));
    store.write(draft('1', 'SELECT 1'));
    expect(store.ids()).toEqual(['1', '2', '10']);
    expect(fs.readdirSync(dir).sort()).toEqual(['1.json', '10.json', '2.json']);
    if (process.platform !== 'win32') {
      expect(fs.statSync(path.join(dir, '2.json')).mode & 0o077).toBe(0);
      expect(fs.statSync(dir).mode & 0o077).toBe(0);
    }
    store.write(draft('2', 'SELECT 2 -- again'));
    expect(store.read('2').text).toBe('SELECT 2 -- again');
    expect(store.read('10').text).toBe('SELECT 10');
  });

  test('a draft without text is not kept', () => {
    const dir = freshDir();
    const store = openDrafts(dir);
    store.write(draft('1', 'SELECT 1'));
    store.write(draft('2', 'SELECT 2'));
    store.write(draft('1', '  \n'));
    expect(store.ids()).toEqual(['2']);
    expect(store.read('1')).toEqual(emptyDraft('1'));
    expect(() => store.write(draft('7', ''))).not.toThrow();
  });

  test('a draft that is not there, or cannot be read, is an empty one', () => {
    const dir = freshDir();
    const store = openDrafts(dir);
    expect(store.ids()).toEqual([]);
    expect(store.read('3')).toEqual({
      id: '3', text: '', connKey: '', database: '', maxRows: 1000,
    });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '4.json'), '{"text": "SELECT');
    expect(store.read('4')).toEqual(emptyDraft('4'));
  });

  test('what is read is checked field by field', () => {
    const dir = freshDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '5.json'), JSON.stringify({
      id: '99', text: 'SELECT 5', connKey: 7, database: null, maxRows: 123456, password: 'x',
    }));
    expect(openDrafts(dir).read('5')).toEqual({
      id: '5', text: 'SELECT 5', connKey: '', database: '', maxRows: 1000,
    });
  });

  test('only numbered drafts are listed and written; a name cannot leave the directory', () => {
    const dir = freshDir();
    const store = openDrafts(dir);
    store.write(draft('1', 'SELECT 1'));
    store.write(draft('../escaped', 'SELECT 0'));
    store.write(draft('0', 'SELECT 0'));
    fs.writeFileSync(path.join(dir, 'notes.json'), '{}');
    fs.writeFileSync(path.join(dir, '3.json.tmp'), '{}');
    expect(store.ids()).toEqual(['1']);
    expect(fs.existsSync(path.join(path.dirname(dir), 'escaped.json'))).toBe(false);
    expect(store.read('../escaped')).toEqual(emptyDraft('../escaped'));
  });

  test('a directory that cannot be made does not stop the typing', () => {
    const blocked = path.join(root, 'a-file');
    fs.writeFileSync(blocked, 'x');
    const store = openDrafts(path.join(blocked, 'drafts'));
    expect(() => store.write(draft('1', 'SELECT 1'))).not.toThrow();
    expect(store.ids()).toEqual([]);
    expect(store.read('1')).toEqual(emptyDraft('1'));
  });
});

describe('drafts of a project without a file', () => {
  test('are kept in memory for as long as the window, and nowhere on disk', () => {
    const before = fs.existsSync(userData) ? fs.readdirSync(userData) : [];
    openDrafts('').write(draft('1', 'SELECT 1'));
    openDrafts('').write(draft('2', 'SELECT 2'));
    expect(openDrafts('').read('1')).toEqual(draft('1', 'SELECT 1'));
    expect(openDrafts('').ids()).toEqual(['1', '2']);
    openDrafts('').write(draft('1', ''));
    expect(openDrafts('').ids()).toEqual(['2']);
    expect(openDrafts('').read('1')).toEqual(emptyDraft('1'));
    expect(fs.existsSync(userData) ? fs.readdirSync(userData) : []).toEqual(before);
  });

  test('say whether they hold text that exists nowhere else', () => {
    openDrafts('').ids().forEach(id => openDrafts('').write(draft(id, '')));
    expect(memoryDraftsHeld()).toBe(false);
    openDrafts('').write(draft('7', 'SELECT 7'));
    expect(memoryDraftsHeld()).toBe(true);
    openDrafts('').write(draft('7', '   '));
    expect(memoryDraftsHeld()).toBe(false);
  });
});

describe('where the query tabs of a project point', () => {
  const shop = { connKey: 'conn-a', database: 'shop' };
  const nowhere = { connKey: '', database: '' };

  test('a draft with nothing kept starts where the project was last pointed; a kept one is as saved', () => {
    const dir = freshDir();
    const store = openDrafts(dir);
    store.write(draft('1', 'SELECT 1', { connKey: '', database: '' }));
    store.write(draft('2', 'SELECT 2', { connKey: 'conn-b', database: 'hr' }));
    store.point(shop);
    expect(store.read('3')).toEqual({ ...emptyDraft('3'), ...shop });
    expect(store.read('1')).toEqual(draft('1', 'SELECT 1', { connKey: '', database: '' }));
    expect(store.read('2')).toEqual(draft('2', 'SELECT 2', { connKey: 'conn-b', database: 'hr' }));
  });

  test('is remembered on disk, by another reader too, readable by the owner only', () => {
    const dir = freshDir();
    openDrafts(dir).point(shop);
    expect(openDrafts(dir).target()).toEqual(shop);
    expect(fs.readdirSync(dir)).toEqual(['target.json']);
    if (process.platform !== 'win32') {
      expect(fs.statSync(path.join(dir, 'target.json')).mode & 0o077).toBe(0);
      expect(fs.statSync(dir).mode & 0o077).toBe(0);
    }
  });

  test('holds a connection and a database, nothing else', () => {
    const dir = freshDir();
    openDrafts(dir).point({ ...shop, password: 'x', url: 'jdbc:mysql://h/shop' });
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'target.json'), 'utf8'))).toEqual(shop);
  });

  test('pointing nowhere forgets', () => {
    const dir = freshDir();
    const store = openDrafts(dir);
    store.point(shop);
    store.point(nowhere);
    expect(store.target()).toEqual(nowhere);
    expect(store.read('1')).toEqual(emptyDraft('1'));
    expect(fs.existsSync(path.join(dir, 'target.json'))).toBe(false);
    expect(() => openDrafts(freshDir()).point(nowhere)).not.toThrow();
  });

  test('is not a draft', () => {
    const dir = freshDir();
    const store = openDrafts(dir);
    store.write(draft('1', 'SELECT 1'));
    store.point(shop);
    expect(store.ids()).toEqual(['1']);
  });

  test('a target that cannot be read is nothing remembered', () => {
    const dir = freshDir();
    const store = openDrafts(dir);
    fs.mkdirSync(dir, { recursive: true });
    ['{"connKey": "conn-a', '[1]', '"shop"', 'null'].forEach((broken) => {
      fs.writeFileSync(path.join(dir, 'target.json'), broken);
      expect(store.target()).toEqual(nowhere);
      expect(store.read('1')).toEqual(emptyDraft('1'));
    });
    fs.writeFileSync(path.join(dir, 'target.json'), JSON.stringify({ connKey: 7, database: 'shop' }));
    expect(store.target()).toEqual({ connKey: '', database: 'shop' });
  });

  test('a directory that cannot be made does not stop the tab', () => {
    const blocked = path.join(root, 'another-file');
    fs.writeFileSync(blocked, 'x');
    const store = openDrafts(path.join(blocked, 'drafts'));
    expect(() => store.point(shop)).not.toThrow();
    expect(store.target()).toEqual(nowhere);
  });

  test('pointing where it already points writes nothing', () => {
    const dir = freshDir();
    const store = openDrafts(dir);
    store.point(shop);
    const file = path.join(dir, 'target.json');
    const before = fs.statSync(file).ino;
    store.point({ ...shop });
    openDrafts(dir).point(shop);
    expect(fs.statSync(file).ino).toBe(before);
    store.point({ ...shop, database: 'hr' });
    expect(fs.statSync(file).ino).not.toBe(before);
    expect(fs.readdirSync(dir)).toEqual(['target.json']);
  });

  test('a project without a file remembers it in memory; it is not text that would be lost', () => {
    openDrafts('').ids().forEach(id => openDrafts('').write(draft(id, '')));
    openDrafts('').point(shop);
    expect(openDrafts('').target()).toEqual(shop);
    expect(openDrafts('').read('9')).toEqual({ ...emptyDraft('9'), ...shop });
    expect(memoryDraftsHeld()).toBe(false);
    openDrafts('').point(nowhere);
    expect(openDrafts('').read('9')).toEqual(emptyDraft('9'));
  });
});

describe('the draft the toolbar button opens', () => {
  test.each([
    [[], [], '1'],
    [['1', '2'], [], '1'],
    [['1', '2', '5'], ['1'], '2'],
    [['10', '2'], ['1'], '2'],
    [['1', '2'], ['1', '2'], '3'],
    [['2'], ['1', '2'], '3'],
    [[], ['1', '3'], '2'],
    [['1'], ['1', '2', '3'], '4'],
  ])('kept %j, open %j -> %s', (kept, open, expected) => {
    expect(draftToOpen(kept, open)).toBe(expected);
  });
});
