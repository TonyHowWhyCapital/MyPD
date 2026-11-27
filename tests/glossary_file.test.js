import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  resolveSharedPath, readSharedGlossary, writeSharedGlossary, syncProjectGlossary,
  newSharedGlossaryText, SHARED_TYPE,
} from '../src/lib/glossary_file';

const NOW = '2026-03-01T00:00:00.000Z';
const term = (id, defName, extra = {}) => ({
  id,
  defName,
  english: '',
  synonyms: '',
  definition: '',
  examples: '',
  source: '',
  status: 'draft',
  related: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...extra,
});

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glossary-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const sub = (...p) => {
  const full = path.join(dir, ...p);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  return full;
};

describe('shared glossary file', () => {
  test('writes sorted, pretty JSON atomically and reads it back', () => {
    const file = sub('g.glossary.json');
    writeSharedGlossary(file, [term('b', 'Beta'), term('a', 'Alpha')]);
    const text = fs.readFileSync(file, 'utf8');
    expect(text).toContain('\n  "terms": [');
    expect(JSON.parse(text)).toMatchObject({ type: SHARED_TYPE, version: 1 });
    const read = readSharedGlossary(file);
    expect(read.ok).toBe(true);
    expect(read.terms.map(t => t.defName)).toEqual(['Alpha', 'Beta']);
    expect(fs.readdirSync(dir)).toEqual(['g.glossary.json']);
  });

  test('reports missing, invalid and unreadable files', () => {
    expect(readSharedGlossary(sub('none.json'))).toMatchObject({ ok: false, reason: 'missing' });
    const bad = sub('bad.json');
    fs.writeFileSync(bad, '{"hello": 1}');
    expect(readSharedGlossary(bad)).toMatchObject({ ok: false, reason: 'invalid' });
    fs.writeFileSync(bad, 'not json');
    expect(readSharedGlossary(bad)).toMatchObject({ ok: false, reason: 'invalid' });
    fs.writeFileSync(bad, JSON.stringify({ type: SHARED_TYPE, version: 9, terms: [] }));
    expect(readSharedGlossary(bad)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(readSharedGlossary(dir)).toMatchObject({ ok: false, reason: 'unreadable' });
  });

  test('relPath wins over a stale absolute path', () => {
    const project = sub('proj', 'a.chnr.json');
    const real = sub('proj', 'shared.glossary.json');
    fs.writeFileSync(real, '{}');
    const stale = path.join(os.tmpdir(), 'gone-machine', 'shared.glossary.json');
    expect(resolveSharedPath(project, { path: stale, relPath: 'shared.glossary.json' }))
      .toMatchObject({ path: real, via: 'relPath', found: true });
    expect(resolveSharedPath(project, { path: real, relPath: 'nope.json' }))
      .toMatchObject({ path: real, via: 'path', found: true });
    expect(resolveSharedPath(project, { path: stale }).found).toBe(false);
  });

  test('a new file is created, an existing glossary kept, any other file refused', () => {
    expect(JSON.parse(newSharedGlossaryText(sub('new.json')))).toMatchObject({ terms: [] });
    const good = sub('good.json');
    writeSharedGlossary(good, [term('a', 'A')]);
    expect(newSharedGlossaryText(good)).toBe(fs.readFileSync(good, 'utf8'));
    const other = sub('other.json');
    fs.writeFileSync(other, '{"name": "a project"}');
    expect(() => newSharedGlossaryText(other)).toThrow('invalid');
  });
});

describe('syncProjectGlossary', () => {
  const projectPath = () => sub('proj', 'p.chnr.json');
  const linked = (file, glossary, synced = []) => ({
    glossary,
    glossaryLink: { path: file, relPath: path.relative(path.dirname(projectPath()), file), synced },
  });
  const proj = (id, defName, extra = {}) => ({ ...term(id, defName), groups: [], ...extra });

  test('unlinked: nothing happens', () => {
    const ds = { glossary: [proj('a', 'A', { shared: true })] };
    expect(syncProjectGlossary(ds, projectPath(), { now: NOW })).toMatchObject({
      status: 'unlinked', dataSource: ds,
    });
  });

  test('missing file leaves everything alone', () => {
    const ds = linked(sub('proj', 'gone.glossary.json'), [proj('a', 'A', { shared: true })], ['a']);
    const r = syncProjectGlossary(ds, projectPath(), { now: NOW });
    expect(r.status).toBe('missing');
    expect(r.dataSource).toBe(ds);
    expect(fs.existsSync(ds.glossaryLink.path)).toBe(false);
  });

  test('a JSON file that is not a glossary is never overwritten', () => {
    const file = sub('proj', 'config.json');
    const original = '{"name": "something else"}';
    fs.writeFileSync(file, original);
    const ds = linked(file, [proj('a', 'A', { shared: true })]);
    const r = syncProjectGlossary(ds, projectPath(), { now: NOW });
    expect(r.status).toBe('invalid');
    expect(r.dataSource).toBe(ds);
    expect(fs.readFileSync(file, 'utf8')).toBe(original);
  });

  test('pushes new shared terms, pulls new ones, and updates the link', () => {
    const file = sub('proj', 's.glossary.json');
    writeSharedGlossary(file, [term('n', 'Newcomer')]);
    const ds = linked(file, [proj('a', 'Mine', { shared: true }), proj('p', 'Local')]);
    const r = syncProjectGlossary(ds, projectPath(), { now: NOW });
    expect(r.status).toBe('synced');
    expect(r.dataSource.glossary.map(t => t.id)).toEqual(['a', 'p', 'n']);
    expect(r.dataSource.glossaryLink.synced).toEqual(['a', 'n']);
    expect(r.report.pulled).toEqual(['Newcomer']);
    expect(r.report.pushed).toEqual(['Mine']);
    expect(readSharedGlossary(file).terms.map(t => t.defName)).toEqual(['Mine', 'Newcomer']);
    const again = syncProjectGlossary(r.dataSource, projectPath(), { now: NOW });
    expect(again.dataSource).toBe(r.dataSource);
    expect(again.report.fileChanged).toBe(false);
  });

  test('remaps the links of a field when a local term yields to the file term', () => {
    const file = sub('proj', 's.glossary.json');
    writeSharedGlossary(file, [term('s', 'Order')]);
    const ds = {
      ...linked(file, [proj('local', 'order')]),
      entities: [{ id: 'e', fields: [{ id: 'f', glossaryRefs: ['local'] }] }],
    };
    const r = syncProjectGlossary(ds, projectPath(), { now: NOW });
    expect(r.dataSource.entities[0].fields[0].glossaryRefs).toEqual(['s']);
    expect(r.dataSource.glossary.map(t => t.id)).toEqual(['s']);
  });

  test('a stale absolute path is repaired from the relative one', () => {
    const file = sub('proj', 's.glossary.json');
    writeSharedGlossary(file, []);
    const ds = linked(file, []);
    ds.glossaryLink.path = path.join(os.tmpdir(), 'other-machine', 's.glossary.json');
    const r = syncProjectGlossary(ds, projectPath(), { now: NOW });
    expect(r.dataSource.glossaryLink.path).toBe(file);
  });

  test('a failed write keeps the project as it was', () => {
    const file = sub('proj', 's.glossary.json');
    writeSharedGlossary(file, []);
    const ds = linked(file, [proj('a', 'A', { shared: true })]);
    fs.chmodSync(path.dirname(file), 0o555);
    try {
      const r = syncProjectGlossary(ds, projectPath(), { now: NOW });
      if (process.getuid && process.getuid() !== 0) {
        expect(r.status).toBe('error');
        expect(r.dataSource).toBe(ds);
      }
    } finally {
      fs.chmodSync(path.dirname(file), 0o755);
    }
  });

  test('write: false only computes', () => {
    const file = sub('proj', 's.glossary.json');
    writeSharedGlossary(file, []);
    const ds = linked(file, [proj('a', 'A', { shared: true })]);
    const r = syncProjectGlossary(ds, projectPath(), { write: false, now: NOW });
    expect(r.report.pushed).toEqual(['A']);
    expect(r.dataSource).toBe(ds);
    expect(readSharedGlossary(file).terms).toEqual([]);
  });
});
