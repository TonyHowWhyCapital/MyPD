import fs from 'fs';
import path from 'path';
import { KIND, KINDS, FOLDERS } from '../src/lib/sqlconsole/catalog/kinds';

const JAVA = path.join(__dirname, '..', 'scripts', 'java', 'mypd', 'Catalog.java');

describe('the kinds the tree knows', () => {
  test('each has an icon, a label and a place in the order, once', () => {
    expect(new Set(KINDS.map(k => k.id)).size).toBe(KINDS.length);
    KINDS.forEach((kind) => {
      expect(kind.icon).toMatch(/^(fa|icon)-/);
      expect(kind.label).toBe(`sqlConsole.catalog.kind.${kind.id}`);
      expect(Object.isFrozen(kind)).toBe(true);
      expect(KIND[kind.id]).toBe(kind);
    });
  });

  test('what an object opens to are folders that exist, and only a table has triggers', () => {
    KINDS.forEach(kind => kind.opens.forEach(folder => expect(FOLDERS[folder]).toBeDefined()));
    expect(KINDS.filter(k => k.opens.includes('triggers')).map(k => k.id)).toEqual(['table']);
    expect(KINDS.filter(k => k.opens.length > 0).map(k => k.details).sort()).toEqual(['table', 'view']);
  });

  test('every folder and kind with details is one the store can ask for', () => {
    expect(KINDS.filter(k => k.details).map(k => k.id)).toEqual(['table', 'view', 'procedure', 'function']);
  });

  // mypd.Catalog says which kinds a dialect lists; the two lists of ids must be one
  (fs.existsSync(JAVA) ? test : test.skip)('are the kinds of mypd.Catalog, in its order', () => {
    const source = fs.readFileSync(JAVA, 'utf8');
    const list = /KINDS\s*=\s*\{([^}]*)\}/.exec(source)[1];
    const ids = list.split(',').map(part => part.trim().replace(/^"|"$/g, '')).filter(Boolean);
    expect(KINDS.map(k => k.id)).toEqual(ids);
  });
});
