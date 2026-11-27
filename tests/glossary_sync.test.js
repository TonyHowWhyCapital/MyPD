import {
  syncGlossary, applyRemap, sharedFileTerm, reportCount, reportSummary,
} from '../src/lib/glossary_sync';
import { touchTerm } from '../src/lib/glossary';

const T1 = '2026-01-01T00:00:00.000Z';
const T2 = '2026-02-01T00:00:00.000Z';
const T3 = '2026-03-01T00:00:00.000Z';

const term = (id, defName, extra = {}) => ({
  id,
  defName,
  english: '',
  synonyms: '',
  definition: '',
  examples: '',
  source: '',
  status: 'draft',
  groups: [],
  related: [],
  ...extra,
});
const shared = (id, defName, extra = {}) => term(id, defName, {
  shared: true, updatedAt: T1, ...extra,
});
const fileTerm = (id, defName, extra = {}) => sharedFileTerm(
  term(id, defName, { updatedAt: T1, ...extra }),
  new Set([id, ...(extra.related || [])]),
);

const run = args => syncGlossary({
  terms: [], synced: [], fileTerms: [], now: T3, ...args,
});

describe('syncGlossary content', () => {
  test('the later updatedAt wins, the project keeps groups and project-only related', () => {
    const r = run({
      terms: [shared('a', 'Old', { groups: ['g1'], related: ['p1'], updatedAt: T1 }), term('p1', 'Local')],
      synced: ['a'],
      fileTerms: [fileTerm('a', 'New', { definition: 'from file', updatedAt: T2 })],
    });
    const a = r.terms.find(t => t.id === 'a');
    expect(a.defName).toBe('New');
    expect(a.definition).toBe('from file');
    expect(a.updatedAt).toBe(T2);
    expect(a.groups).toEqual(['g1']);
    expect(a.related).toEqual(['p1']);
    expect(r.report.updated).toEqual(['New']);
    expect(r.report.projectChanged).toBe(true);
  });

  test('a newer project term is pushed to the file', () => {
    const r = run({
      terms: [shared('a', 'Mine', { updatedAt: T2 })],
      synced: ['a'],
      fileTerms: [fileTerm('a', 'Theirs', { updatedAt: T1 })],
    });
    expect(r.terms[0].defName).toBe('Mine');
    expect(r.fileTerms[0].defName).toBe('Mine');
    expect(r.report.pushed).toEqual(['Mine']);
    expect(r.report.fileChanged).toBe(true);
    expect(r.report.projectChanged).toBe(false);
  });

  test('a tie goes to the file and a missing updatedAt is the oldest', () => {
    const tie = run({
      terms: [shared('a', 'Mine', { updatedAt: T1 })],
      synced: ['a'],
      fileTerms: [fileTerm('a', 'Theirs', { updatedAt: T1 })],
    });
    expect(tie.terms[0].defName).toBe('Theirs');
    const missing = run({
      terms: [shared('a', 'Mine', { updatedAt: undefined })],
      synced: ['a'],
      fileTerms: [fileTerm('a', 'Theirs', { updatedAt: T1 })],
    });
    expect(missing.terms[0].defName).toBe('Theirs');
    const projectNewer = run({
      terms: [shared('a', 'Mine', { updatedAt: T1 })],
      synced: ['a'],
      fileTerms: [fileTerm('a', 'Theirs', { updatedAt: undefined })],
    });
    expect(projectNewer.terms[0].defName).toBe('Mine');
  });

  test('related ids of shared terms follow the winner, those of project-only terms stay', () => {
    const r = run({
      terms: [
        shared('a', 'A', { related: ['b', 'p1'], updatedAt: T1 }), shared('b', 'B'), shared('c', 'C'),
        term('p1', 'Local'),
      ],
      synced: ['a', 'b', 'c'],
      fileTerms: [
        fileTerm('a', 'A', { related: ['c'], updatedAt: T2 }), fileTerm('b', 'B'), fileTerm('c', 'C'),
      ],
    });
    expect(r.terms.find(t => t.id === 'a').related.sort()).toEqual(['c', 'p1']);
    expect(r.fileTerms.find(t => t.id === 'a').related).toEqual(['c']);
  });
});

describe('syncGlossary equal texts with different stamps', () => {
  test('both sides end on the later stamp, so a stale third edit cannot win', () => {
    const olderHere = syncGlossary({
      terms: [shared('a', 'Order', { updatedAt: T1 })],
      synced: ['a'],
      fileTerms: [fileTerm('a', 'Order', { updatedAt: T3 })],
    });
    expect(olderHere.terms[0].updatedAt).toBe(T3);
    expect(olderHere.fileTerms[0].updatedAt).toBe(T3);
    expect(olderHere.report.fileChanged).toBe(false);
    const newerHere = syncGlossary({
      terms: [shared('a', 'Order', { updatedAt: T3 })],
      synced: ['a'],
      fileTerms: [fileTerm('a', 'Order', { updatedAt: T1 })],
    });
    expect(newerHere.terms[0].updatedAt).toBe(T3);
    expect(newerHere.fileTerms[0].updatedAt).toBe(T3);
    // a third project that edited in between now loses to the file
    const stale = syncGlossary({
      terms: [shared('a', 'Old order', { updatedAt: T2 })],
      synced: ['a'],
      fileTerms: olderHere.fileTerms,
    });
    expect(stale.terms[0].defName).toBe('Order');
  });
});

describe('syncGlossary membership', () => {
  test('in the file, new elsewhere: added to the project as shared', () => {
    const r = run({
      terms: [term('p1', 'Local', { groups: ['g'] })],
      synced: [],
      fileTerms: [fileTerm('n', 'Newcomer')],
    });
    expect(r.terms.map(t => t.id)).toEqual(['p1', 'n']);
    expect(r.terms[1]).toMatchObject({ shared: true, groups: [] });
    expect(r.report.pulled).toEqual(['Newcomer']);
    expect(r.synced).toEqual(['n']);
  });

  test('in the file and in synced, gone from the project: removed from the file', () => {
    const r = run({ terms: [], synced: ['x'], fileTerms: [fileTerm('x', 'Gone')] });
    expect(r.fileTerms).toEqual([]);
    expect(r.report.removed).toEqual(['Gone']);
    expect(r.synced).toEqual([]);
  });

  test('un-shared in the project: leaves the file and stays project-only', () => {
    const r = run({
      terms: [term('x', 'Mine', { shared: false })],
      synced: ['x'],
      fileTerms: [fileTerm('x', 'Mine')],
    });
    expect(r.fileTerms).toEqual([]);
    expect(r.terms[0].id).toBe('x');
    expect(r.terms[0].shared).toBeFalsy();
    expect(r.report.removed).toEqual(['Mine']);
  });

  test('shared here and not in synced: added to the file, stamped when it had no updatedAt', () => {
    const r = run({
      terms: [shared('n', 'Fresh', { updatedAt: undefined })],
      synced: [],
      fileTerms: [],
    });
    expect(r.fileTerms).toHaveLength(1);
    expect(r.fileTerms[0]).toMatchObject({ id: 'n', updatedAt: T3 });
    expect(r.terms[0].updatedAt).toBe(T3);
    expect(r.report.pushed).toEqual(['Fresh']);
    expect(r.synced).toEqual(['n']);
  });

  test('shared here, in synced, gone from the file: demoted, never deleted', () => {
    const r = run({
      terms: [shared('x', 'Orphan', { groups: ['g'], related: ['p'] }), term('p', 'P')],
      synced: ['x'],
      fileTerms: [],
    });
    expect(r.terms.map(t => t.id)).toEqual(['x', 'p']);
    expect(r.terms[0].shared).toBe(false);
    expect(r.terms[0].groups).toEqual(['g']);
    expect(r.report.demoted).toEqual(['Orphan']);
    expect(r.fileTerms).toEqual([]);
    expect(r.synced).toEqual([]);
  });
});

describe('syncGlossary name collisions', () => {
  test('pull: a project-only term with the same name is replaced and remapped, groups carried', () => {
    const r = run({
      terms: [term('local', ' customer ', { groups: ['g'], definition: 'mine' }), term('o', 'Other')],
      synced: [],
      fileTerms: [fileTerm('s', 'Customer', { definition: 'shared' })],
    });
    expect(r.terms.map(t => t.id)).toEqual(['s', 'o']);
    expect(r.terms[0]).toMatchObject({
      shared: true, groups: ['g'], definition: 'shared',
    });
    expect(r.remap).toEqual({ local: 's' });
    expect(r.report.adopted).toEqual(['Customer']);
  });

  test('pull and push: a locally shared term not yet in the file yields to the file term', () => {
    const r = run({
      terms: [shared('local', 'Order', { updatedAt: T3, definition: 'mine' })],
      synced: [],
      fileTerms: [fileTerm('s', 'order', { definition: 'theirs' })],
    });
    expect(r.terms).toHaveLength(1);
    expect(r.terms[0]).toMatchObject({ id: 's', definition: 'theirs' });
    expect(r.remap).toEqual({ local: 's' });
    expect(r.fileTerms.map(t => t.id)).toEqual(['s']);
    expect(r.report.adopted).toEqual(['order']);
  });

  test('related ids that pointed at the replaced term are remapped', () => {
    const r = run({
      terms: [term('local', 'Order'), shared('k', 'K', { related: ['local'], updatedAt: T2 })],
      synced: ['k'],
      fileTerms: [fileTerm('s', 'Order'), fileTerm('k', 'K')],
    });
    expect(r.terms.find(t => t.id === 'k').related).toEqual(['s']);
    expect(r.fileTerms.find(t => t.id === 'k').related).toEqual(['s']);
  });

  test('applyRemap rewrites refs on entities and logic entities, and related', () => {
    const ds = {
      entities: [{ id: 'e', fields: [{ id: 'f', glossaryRefs: ['a', 'b'], glossaryIgnore: ['a'] }, { id: 'g' }] }],
      logicEntities: [{ id: 'l', fields: [{ id: 'f', glossaryRefs: ['a', 'b'] }] }],
      glossary: [term('b', 'B', { related: ['a', 'c'] })],
    };
    const out = applyRemap(ds, { a: 'b' });
    expect(out.entities[0].fields[0]).toMatchObject({ glossaryRefs: ['b'], glossaryIgnore: ['b'] });
    expect(out.entities[0].fields[1]).toBe(ds.entities[0].fields[1]);
    expect(out.logicEntities[0].fields[0].glossaryRefs).toEqual(['b']);
    expect(out.glossary[0].related).toEqual(['c']);
    expect(applyRemap(ds, {})).toBe(ds);
  });
});

describe('syncGlossary properties', () => {
  const scenarios = {
    empty: {},
    pull: { fileTerms: [fileTerm('n', 'N')] },
    push: { terms: [shared('n', 'N', { updatedAt: undefined })] },
    demote: { terms: [shared('x', 'X')], synced: ['x'] },
    removeFromFile: { synced: ['x'], fileTerms: [fileTerm('x', 'X')] },
    adopt: { terms: [term('l', 'Dup', { groups: ['g'] })], fileTerms: [fileTerm('s', 'dup')] },
    update: {
      terms: [shared('a', 'Old', { related: ['p'] }), term('p', 'P')],
      synced: ['a'],
      fileTerms: [fileTerm('a', 'New', { updatedAt: T2 })],
    },
    projectWins: {
      terms: [shared('a', 'Mine', { updatedAt: T2, related: ['b'] }), shared('b', 'B')],
      synced: ['a', 'b'],
      fileTerms: [fileTerm('a', 'Theirs'), fileTerm('b', 'B')],
    },
    relink: { terms: [term('a', 'A')], fileTerms: [fileTerm('a', 'A')] },
    dupInFile: { fileTerms: [fileTerm('a', 'Same'), fileTerm('b', 'same')] },
  };
  Object.keys(scenarios).forEach((name) => {
    test(`applied to its own output nothing changes: ${name}`, () => {
      const first = run(scenarios[name]);
      const second = run({ terms: first.terms, synced: first.synced, fileTerms: first.fileTerms });
      expect(second.terms).toBe(first.terms);
      expect(second.fileTerms).toEqual(first.fileTerms);
      expect(second.synced).toEqual(first.synced);
      expect(second.remap).toEqual({});
      expect(reportCount(second.report)).toBe(0);
      expect(second.report.projectChanged).toBe(false);
      expect(second.report.fileChanged).toBe(false);
    });
  });

  test('the order of the project terms is kept and pulled terms append', () => {
    const r = run({
      terms: [term('z', 'Z'), shared('a', 'A'), term('m', 'M')],
      synced: ['a'],
      fileTerms: [fileTerm('a', 'A'), fileTerm('n1', 'N1'), fileTerm('n2', 'N2')],
    });
    expect(r.terms.map(t => t.id)).toEqual(['z', 'a', 'm', 'n1', 'n2']);
  });

  test('a project-only term is never lost', () => {
    const only = [term('p1', 'P1', { definition: 'keep' }), term('p2', 'P2')];
    const cases = [
      { synced: ['p1'], fileTerms: [] },
      { synced: ['p1'], fileTerms: [fileTerm('p1', 'P1')] },
      { synced: [], fileTerms: [fileTerm('x', 'p1'), fileTerm('y', 'P2')] },
    ];
    cases.forEach((c) => {
      const r = run({ terms: only, ...c });
      ['p1', 'p2'].forEach((id) => {
        const got = r.terms.find(t => t.id === id) || r.terms.find(t => r.remap[id] === t.id);
        expect(got).toBeTruthy();
      });
    });
    const keep = run({ terms: only, synced: ['p1'], fileTerms: [fileTerm('p1', 'P1')] });
    expect(keep.terms.find(t => t.id === 'p1').definition).toBe('keep');
  });
});

describe('two projects through one file', () => {
  const sync = (project, file) => {
    const r = syncGlossary({
      terms: project.terms, synced: project.synced, fileTerms: file.terms, now: T3,
    });
    return { project: { terms: r.terms, synced: r.synced }, file: { terms: r.fileTerms }, r };
  };

  test('share, pull, edit, pull, delete, demote, concurrent rename', () => {
    let file = { terms: [] };
    let A = { terms: [term('a', 'Customer'), term('loc', 'Local')], synced: [] };
    let B = { terms: [], synced: [] };

    A = { ...A, terms: A.terms.map(t => (t.id === 'a' ? touchTerm(t, { ...t, shared: true }, T1) : t)) };
    let out = sync(A, file);
    A = out.project;
    file = out.file;
    expect(file.terms.map(t => t.defName)).toEqual(['Customer']);

    out = sync(B, file);
    B = out.project;
    file = out.file;
    expect(B.terms.map(t => t.defName)).toEqual(['Customer']);

    B = { ...B, terms: B.terms.map(t => touchTerm(t, { ...t, definition: 'edited in B' }, T2)) };
    out = sync(B, file);
    B = out.project;
    file = out.file;
    out = sync(A, file);
    A = out.project;
    file = out.file;
    expect(A.terms.find(t => t.id === 'a').definition).toBe('edited in B');
    expect(A.terms.find(t => t.id === 'loc')).toBeTruthy();

    A = { ...A, terms: A.terms.filter(t => t.id !== 'a') };
    out = sync(A, file);
    A = out.project;
    file = out.file;
    expect(file.terms).toEqual([]);
    out = sync(B, file);
    B = out.project;
    expect(B.terms[0]).toMatchObject({ id: 'a', shared: false, definition: 'edited in B' });
    expect(out.r.report.demoted).toEqual(['Customer']);

    B = { ...B, terms: B.terms.map(t => touchTerm(t, { ...t, shared: true }, T1)) };
    out = sync(B, file);
    B = out.project;
    file = out.file;
    out = sync(A, file);
    A = out.project;
    file = out.file;
    A = { ...A, terms: A.terms.map(t => (t.id === 'a' ? touchTerm(t, { ...t, defName: 'Client' }, T2) : t)) };
    B = { ...B, terms: B.terms.map(t => (t.id === 'a' ? touchTerm(t, { ...t, defName: 'Buyer' }, T3) : t)) };
    out = sync(A, file);
    A = out.project;
    file = out.file;
    out = sync(B, file);
    B = out.project;
    file = out.file;
    out = sync(A, file);
    A = out.project;
    expect(A.terms.find(t => t.id === 'a').defName).toBe('Buyer');
    expect(B.terms.find(t => t.id === 'a').defName).toBe('Buyer');
    expect(file.terms[0].defName).toBe('Buyer');
  });
});

describe('touchTerm', () => {
  test('stamps only when shared content changes', () => {
    const t = term('a', 'A', { shared: true, updatedAt: T1 });
    expect(touchTerm(t, { ...t, groups: ['g'] }, T2).updatedAt).toBe(T1);
    expect(touchTerm(t, { ...t, definition: 'x' }, T2).updatedAt).toBe(T2);
    expect(touchTerm(t, { ...t, shared: false }, T2).updatedAt).toBe(T2);
    expect(touchTerm(t, { ...t, related: ['q'] }, T2).updatedAt).toBe(T2);
  });
});

describe('reportSummary', () => {
  const text = (id, data) => (id.endsWith('summary') ? `[${data.parts}]` : `${id.split('.').pop()} ${data.count}`);
  const empty = {
    pulled: [], updated: [], pushed: [], removed: [], demoted: [], adopted: [],
  };

  test('names each non-empty part and is empty when nothing happened', () => {
    expect(reportSummary(empty, text)).toBe('');
    const out = reportSummary({ ...empty, updated: ['a', 'b'], demoted: ['c'] }, text);
    expect(out).toBe('[updated 2、demoted 1]');
  });
});
