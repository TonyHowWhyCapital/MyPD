import { SHARED_CONTENT_FIELDS } from './glossary';

// Pure three-way merge between the shared terms of a project and a shared glossary file.
// `synced` holds the ids that were in the file at the last successful sync: it tells a term
// that is new on one side from one the other side removed.

const normName = name => String(name || '').trim().toLowerCase();

const time = (value) => {
  const t = Date.parse(value);
  return Number.isNaN(t) ? -Infinity : t;
};

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const uniq = list => list.filter((v, i) => list.indexOf(v) === i);

const sameSet = (a, b) => a.length === b.length && a.every(v => b.includes(v));

export const sharedFileTerm = (term, sharedIds) => {
  const ids = sharedIds instanceof Set ? sharedIds : new Set(sharedIds);
  const out = { id: term.id };
  SHARED_CONTENT_FIELDS.forEach((f) => {
    if (f === 'related') {
      out.related = uniq((term.related || []).filter(id => ids.has(id) && id !== term.id));
    } else if (f === 'status') {
      out.status = term.status || 'draft';
    } else {
      out[f] = term[f] === undefined || term[f] === null ? '' : term[f];
    }
  });
  out.updatedAt = term.updatedAt || '';
  return out;
};

const contentKey = (t) => {
  const { updatedAt, related, ...rest } = t;
  return JSON.stringify({ ...rest, related: [...(related || [])].sort() });
};

const fileKey = t => JSON.stringify({ ...t, related: [...(t.related || [])].sort() });

const sameFile = (a, b) => {
  if (a.length !== b.length) return false;
  const byId = new Map(a.map(t => [t.id, fileKey(t)]));
  return b.every(t => byId.get(t.id) === fileKey(t));
};

const remapList = (list, remap, selfId) => {
  if (!Array.isArray(list)) return list;
  const next = uniq(list.map(id => remap[id] || id).filter(id => id !== selfId));
  return sameJson(next, list) ? list : next;
};

export const syncGlossary = ({
  terms, synced, fileTerms, now,
}) => {
  const input = Array.isArray(terms) ? terms : [];
  const stamp = now || new Date().toISOString();
  const syncedSet = new Set(synced || []);
  const file = [];
  const fileById = new Map();
  (fileTerms || []).forEach((t) => {
    if (t && t.id && !fileById.has(t.id)) {
      fileById.set(t.id, t);
      file.push(t);
    }
  });
  const report = {
    pulled: [],
updated: [],
pushed: [],
removed: [],
demoted: [],
adopted: [],
    projectChanged: false,
fileChanged: false,
  };
  const remap = {};
  let work = input.map(t => ({ ...t }));
  const projectIds = new Set(work.map(t => t.id));

  work = work.map((t) => {
    if (!(t.shared && !fileById.has(t.id) && syncedSet.has(t.id))) return t;
    report.demoted.push(t.defName);
    return { ...t, shared: false };
  });

  const dropIds = new Set();
  const kept = [];
  file.forEach((f) => {
    if (projectIds.has(f.id) || syncedSet.has(f.id)) return;
    const at = work.findIndex(l => l.id !== f.id && !dropIds.has(l.id) && !fileById.has(l.id)
      && normName(l.defName) === normName(f.defName));
    if (at >= 0) {
      const local = work[at];
      remap[local.id] = f.id;
      dropIds.add(local.id);
      work[at] = {
        ...f, shared: true, groups: local.groups || [], related: [...(f.related || [])],
      };
      report.adopted.push(f.defName);
      projectIds.add(f.id);
      return;
    }
    const clash = work.some(l => !dropIds.has(l.id) && fileById.has(l.id)
      && normName(l.defName) === normName(f.defName));
    if (clash) {
      kept.push(f);
      return;
    }
    work.push({ ...f, shared: true, groups: [] });
    projectIds.add(f.id);
    report.pulled.push(f.defName);
  });
  if (Object.keys(remap).length) {
    work = work.map(t => (t.related ? { ...t, related: remapList(t.related, remap, t.id) } : t));
  }

  const isSharedNow = t => t.shared || (fileById.has(t.id) && !syncedSet.has(t.id));
  const sharedIds = new Set(work.filter(isSharedNow).map(t => t.id));
  const projectOnly = new Set(work.filter(t => !sharedIds.has(t.id)).map(t => t.id));

  work = work.map((t) => {
    if (!sharedIds.has(t.id)) return t;
    const f = fileById.get(t.id);
    if (!f) {
      return t.updatedAt ? { ...t, shared: true } : { ...t, shared: true, updatedAt: stamp };
    }
    const fileWins = time(f.updatedAt) >= time(t.updatedAt);
    const wasShared = !!t.shared;
    const mine = sharedFileTerm(t, sharedIds);
    const theirs = sharedFileTerm(f, sharedIds);
    const differs = contentKey(mine) !== contentKey(theirs);
    if (!wasShared) report.pulled.push(t.defName);
    if (!fileWins) {
      if (differs) report.pushed.push(t.defName);
      return wasShared ? t : { ...t, shared: true };
    }
    if (!differs) {
      // equal texts take the later stamp on both sides: writing the older one back would let
      // a stale edit of a third project win over the newer of these two
      const later = time(f.updatedAt) > time(t.updatedAt) ? { updatedAt: f.updatedAt } : {};
      return wasShared && !later.updatedAt ? t : { ...t, shared: true, ...later };
    }
    report.updated.push(f.defName);
    const sharedPart = theirs.related;
    const localPart = (t.related || []).filter(id => projectOnly.has(id));
    const related = sameSet(t.related || [], [...sharedPart, ...localPart])
      ? t.related : uniq([...sharedPart, ...localPart]);
    return {
      ...t,
      shared: true,
      defName: theirs.defName,
      english: theirs.english,
      synonyms: theirs.synonyms,
      definition: theirs.definition,
      examples: theirs.examples,
      source: theirs.source,
      status: theirs.status,
      related,
      updatedAt: theirs.updatedAt,
    };
  });

  const pushedNew = work.filter(t => t.shared && !fileById.has(t.id) && !syncedSet.has(t.id));
  pushedNew.forEach((t) => {
    if (!report.pushed.includes(t.defName)) report.pushed.push(t.defName);
  });
  file.forEach((f) => {
    if (!sharedIds.has(f.id) && !kept.includes(f)) report.removed.push(f.defName);
  });

  const finalShared = work.filter(t => sharedIds.has(t.id));
  const finalIds = new Set(finalShared.map(t => t.id));
  const outById = new Map(finalShared.map(t => [t.id, sharedFileTerm(t, finalIds)]));
  const outFile = [
    ...file.filter(f => finalIds.has(f.id)).map(f => outById.get(f.id)),
    ...kept,
    ...finalShared.filter(t => !fileById.has(t.id)).map(t => outById.get(t.id)),
  ];

  report.fileChanged = !sameFile(file, outFile);
  report.projectChanged = !sameJson(work, input);
  return {
    terms: report.projectChanged ? work : input,
    fileTerms: outFile,
    synced: [...finalIds].sort(),
    remap,
    report,
  };
};

export const reportCount = report => ['pulled', 'updated', 'pushed', 'removed', 'demoted', 'adopted']
  .reduce((n, k) => n + report[k].length, 0);

const ENTITY_PROPS = ['entities', 'logicEntities'];

export const applyRemap = (dataSource, remap) => {
  if (!remap || !Object.keys(remap).length) return dataSource;
  const fix = (list) => {
    const next = list.map(id => remap[id] || id);
    return uniq(next);
  };
  const fixField = (field) => {
    const refs = Array.isArray(field.glossaryRefs) && field.glossaryRefs.some(id => remap[id]);
    const ign = Array.isArray(field.glossaryIgnore) && field.glossaryIgnore.some(id => remap[id]);
    if (!refs && !ign) return field;
    return {
      ...field,
      ...(refs ? { glossaryRefs: fix(field.glossaryRefs) } : {}),
      ...(ign ? { glossaryIgnore: fix(field.glossaryIgnore) } : {}),
    };
  };
  const next = { ...dataSource };
  ENTITY_PROPS.forEach((prop) => {
    if (!dataSource[prop]) return;
    next[prop] = dataSource[prop].map((entity) => {
      const fields = (entity.fields || []).map(fixField);
      return fields.some((f, i) => f !== entity.fields[i]) ? { ...entity, fields } : entity;
    });
  });
  if (dataSource.glossary) {
    next.glossary = dataSource.glossary.map(t => (t.related
      ? { ...t, related: remapList(t.related, remap, t.id) } : t));
  }
  return next;
};

const SUMMARY_PARTS = ['updated', 'pulled', 'pushed', 'removed', 'demoted', 'adopted'];

// `text(id, data)` renders a message of the language pack
export const reportSummary = (report, text) => {
  const parts = SUMMARY_PARTS.filter(k => report[k].length)
    .map(k => text(`glossary.sync.${k}`, { count: report[k].length }));
  return parts.length ? text('glossary.sync.summary', { parts: parts.join('、') }) : '';
};
