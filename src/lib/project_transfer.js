import _ from 'lodash';
import './Math';
import { _mergeDataSource } from './utils';
import { reduceProject } from './datasource_util';
import {
  emptyTerm, touchTerm, termsOf, SHARED_CONTENT_FIELDS,
} from './glossary';
import { getReportTemplates, saveReportTemplate } from './report';
import { separator } from '../../profile';

const keyOf = s => String(s || '').toLowerCase();
const nameOf = s => String(s || '').trim().toLowerCase();
const uniq = list => [...new Set(list)];
const item = x => ({ id: x.id, defKey: x.defKey || '', defName: x.defName || '' });
const byIds = (list, ids) => {
  const set = new Set(ids || []);
  return (list || []).filter(x => set.has(x.id));
};
// Same defKey ignoring case, the way _mergeDataSource matches tables.
const findByKey = (list, x) => (list || []).find(t => keyOf(t.defKey) === keyOf(x.defKey));
// Same defKey exactly, the way _mergeData matches dicts, domains, uiHints and data types.
const findByExactKey = (list, x) => (list || []).find(t => t.defKey === x.defKey);
const findTerm = (terms, x) => terms.find(t => nameOf(t.defName) === nameOf(x.defName));

const uniqueName = (base, taken) => {
  if (!base) return base;
  let name = base;
  for (let n = 1; taken.has(keyOf(name)); n += 1) name = `${base}_${n}`;
  taken.add(keyOf(name));
  return name;
};

const renameAgainst = (list, targetList) => {
  const taken = new Set((targetList || []).map(x => keyOf(x.defKey)));
  return list.map(src => ({ src, as: uniqueName(src.defKey, taken) }));
};

// Items of the source that the selection reaches, each paired with its counterpart in the target.
const resolve = (target, source, selection = {}, { onExisting = 'skip', lang } = {}) => {
  const replace = onExisting === 'replace';
  const sel = k => selection[k] || [];
  const logicIds = new Set((source.logicEntities || []).map(e => e.id));
  const views = byIds(source.views, sel('views'));
  const diagrams = byIds(source.diagrams, sel('diagrams'));
  const cellOrigins = diagrams.flatMap(d => (d.canvasData?.cells || [])
    .filter(c => c.shape === 'table' && c.originKey).map(c => c.originKey));
  const viewRefs = views.flatMap(v => [...(v.refEntities || []),
    ...(v.fields || []).map(f => f.refEntity).filter(Boolean)]);
  const withDeps = (list, selectedIds, pulledIds, find, targetList) => {
    const selected = new Set(selectedIds);
    const all = new Set([...selectedIds, ...pulledIds]);
    return (list || []).filter(x => all.has(x.id)).map(src => ({
      src, selected: selected.has(src.id), match: find(targetList, src) || null,
    }));
  };
  const entities = withDeps(source.entities, sel('entities'),
    [...cellOrigins.filter(id => !logicIds.has(id)), ...viewRefs], findByKey, target.entities);
  const logicEntities = withDeps(source.logicEntities, sel('logicEntities'),
    cellOrigins.filter(id => logicIds.has(id)), findByKey, target.logicEntities);
  // "replace" is the user's word on what was selected; what only comes along is reused as it is
  const takes = p => !p.match || (replace && p.selected);
  const copied = pairs => pairs.filter(takes).map(p => p.src);
  const fields = [...copied(entities), ...views, ...copied(logicEntities)].flatMap(e => e.fields || []);
  const used = prop => fields.map(f => f[prop]).filter(Boolean);
  const domains = byIds(source.domains, used('domain'))
    .map(src => ({ src, match: findByExactKey(target.domains, src) || null }));
  const dicts = withDeps(source.dicts, sel('dicts'), used('refDict'), findByExactKey, target.dicts);
  const uiHints = byIds(source.profile?.uiHint, used('uiHint'));
  const mappings = byIds(source.dataTypeMapping?.mappings,
    [...used('baseType'), ...domains.map(d => d.src.applyFor)]);
  const targetTerms = termsOf(target);
  const terms = byIds(termsOf(source), sel('terms'))
    .map(src => ({ src, match: findTerm(targetTerms, src) || null }));
  const targetTemplates = getReportTemplates(target, lang);
  const takenKeys = new Set(targetTemplates.map(t => keyOf(t.defKey)).filter(Boolean));
  const takenNames = new Set(targetTemplates.map(t => keyOf(t.defName)));
  const reportTemplates = byIds(getReportTemplates(source, lang), sel('reportTemplates'))
    .map(src => ({ src, defKey: uniqueName(src.defKey, takenKeys), defName: uniqueName(src.defName, takenNames) }));
  return {
    replace,
    takes,
    lang,
    entities,
    logicEntities,
    views: renameAgainst(views, target.views),
    diagrams: renameAgainst(diagrams, target.diagrams),
    dicts,
    domains,
    uiHints,
    mappings,
    terms,
    reportTemplates,
    empty: ![entities, logicEntities, views, diagrams, dicts, terms, reportTemplates].some(l => l.length),
  };
};

const splitExisting = pairs => ({
  added: pairs.filter(p => !p.match).map(p => item(p.src)),
  existing: pairs.filter(p => p.match).map(p => item(p.src)),
});
const splitRenamed = pairs => ({
  added: pairs.filter(p => p.as === p.src.defKey).map(p => item(p.src)),
  renamed: pairs.filter(p => p.as !== p.src.defKey).map(p => ({ ...item(p.src), as: p.as })),
});
const dependency = p => ({ ...item(p.src), existing: !!p.match });

// `onExisting` changes which dependencies come along: a skipped table brings none.
export const planTransfer = (target, source, selection, options) => {
  const r = resolve(target, source, selection, options);
  const chosen = pairs => pairs.filter(p => p.selected);
  const pulled = pairs => pairs.filter(p => !p.selected).map(dependency);
  const templates = r.reportTemplates;
  const isRenamed = p => p.defKey !== p.src.defKey || p.defName !== p.src.defName;
  return {
    entities: splitExisting(chosen(r.entities)),
    logicEntities: splitExisting(chosen(r.logicEntities)),
    views: splitRenamed(r.views),
    diagrams: splitRenamed(r.diagrams),
    dicts: splitExisting(chosen(r.dicts)),
    terms: splitExisting(r.terms),
    reportTemplates: {
      added: templates.filter(p => !isRenamed(p)).map(p => item(p.src)),
      renamed: templates.filter(isRenamed).map(p => ({ ...item(p.src), as: p.defName, asKey: p.defKey })),
    },
    dependencies: {
      entities: pulled(r.entities),
      logicEntities: pulled(r.logicEntities),
      dicts: pulled(r.dicts),
      domains: r.domains.map(dependency),
    },
    empty: r.empty,
  };
};

// source term id -> id of that term in the result; terms neither copied nor named alike are absent
const termIdMap = (target, source, r) => {
  const copied = new Map(r.terms.map(p => [p.src.id, p.match ? p.match.id : Math.uuid()]));
  const targetTerms = termsOf(target);
  const map = new Map();
  termsOf(source).forEach((t) => {
    const id = copied.get(t.id) || findTerm(targetTerms, t)?.id;
    if (id) map.set(t.id, id);
  });
  return map;
};

const relinkTerms = termIds => (field) => {
  const relink = list => (Array.isArray(list)
    ? uniq(list.map(id => termIds.get(id)).filter(Boolean)) : list);
  if (!field.glossaryRefs && !field.glossaryIgnore) return field;
  return { ...field, glossaryRefs: relink(field.glossaryRefs), glossaryIgnore: relink(field.glossaryIgnore) };
};

const withFields = fn => e => ({ ...e, fields: (e.fields || []).map(fn) });

// Field references are ids; they travel by the defKey of what they point at.
const refRemapper = (from, to) => {
  const lists = ds => ({
    domain: ds.domains,
    refDict: ds.dicts,
    uiHint: ds.profile?.uiHint,
    baseType: ds.dataTypeMapping?.mappings,
  });
  const fromLists = lists(from);
  const toLists = lists(to);
  return field => Object.keys(fromLists).reduce((f, prop) => {
    if (!f[prop]) return f;
    const ref = (fromLists[prop] || []).find(x => x.id === f[prop]);
    const hit = ref && findByExactKey(toLists[prop], ref);
    return { ...f, [prop]: hit ? hit.id : '' };
  }, field);
};

// Rewrites every id (or `id%port`) found in `value` through `idMap`.
const swapIds = (value, idMap) => {
  if (typeof value === 'string') {
    if (idMap.has(value)) return idMap.get(value);
    const [head, ...rest] = value.split(separator);
    return rest.length && idMap.has(head) ? [idMap.get(head), ...rest].join(separator) : value;
  }
  if (Array.isArray(value)) return value.map(v => swapIds(v, idMap));
  if (value && typeof value === 'object') return _.mapValues(value, v => swapIds(v, idMap));
  return value;
};

// Keeps the target's own items as they were and takes only what the merge appended.
const extend = (before, after) => {
  const added = (after || []).slice((before || []).length);
  return added.length ? [...(before || []), ...added] : before;
};

const entityIndex = ds => new Map([...(ds.entities || []), ...(ds.logicEntities || [])]
  .map(e => [e.id, new Set((e.fields || []).map(f => f.id))]));

const cleanEntity = (e, index) => {
  const own = index.get(e.id) || new Set();
  const resolves = (entityId, fieldId) => index.has(entityId) && index.get(entityId).has(fieldId);
  const next = { ...e };
  if (e.correlations) {
    next.correlations = e.correlations.filter(c => own.has(c.myField) && resolves(c.refEntity, c.refField));
  }
  if (e.indexes) {
    next.indexes = e.indexes.map(i => ({ ...i, fields: (i.fields || []).filter(f => own.has(f.fieldDefKey)) }));
  }
  return {
    ...next,
    fields: (e.fields || []).map((f) => {
      if (!f.refEntity) return f;
      if (!index.has(f.refEntity)) return { ...f, refEntity: '', refEntityField: '' };
      return index.get(f.refEntity).has(f.refEntityField) ? f : { ...f, refEntityField: '' };
    }),
  };
};

const cleanView = (v, index) => ({
  ...cleanEntity(v, index),
  refEntities: (v.refEntities || []).filter(id => index.has(id)),
});

const cleanDiagram = (d, index) => {
  const cells = d.canvasData?.cells || [];
  const tables = cells.filter(c => c.shape === 'table' && !index.has(c.originKey)).map(c => c.id);
  const dropped = new Set(tables);
  const kept = cells.filter(c => !dropped.has(c.id));
  const byId = new Map(kept.map(c => [c.id, c]));
  const endOk = (end) => {
    const cell = byId.get(end?.cell);
    if (!cell) return false;
    const [fieldId, ...rest] = String(end.port || '').split(separator);
    return cell.shape !== 'table' || !rest.length || index.get(cell.originKey).has(fieldId);
  };
  return {
    ...d,
    canvasData: {
      ...d.canvasData,
      cells: kept.filter(c => c.shape !== 'erdRelation' || (endOk(c.source) && endOk(c.target))),
    },
  };
};

// Tables, views, diagrams, dicts and what their fields use, through the import engine.
const mergeModel = (target, source, r, termIds) => {
  const relink = withFields(relinkTerms(termIds));
  const pruned = _.cloneDeep({
    profile: {
      default: { db: source.profile?.default?.db },
      dataTypeSupports: source.profile?.dataTypeSupports || [],
      codeTemplates: [],
      uiHint: r.uiHints,
    },
    entities: r.entities.map(p => relink(p.src)),
    views: r.views.map(p => relink({ ...p.src, defKey: p.as })),
    diagrams: r.diagrams.map(p => ({ ...p.src, defKey: p.as })),
    dicts: r.dicts.map(p => p.src),
    domains: r.domains.map(p => p.src),
    dataTypeMapping: { mappings: r.mappings },
    viewGroups: [],
    standardFields: [],
  });
  // reduceProject knows only physical tables: a diagram cell of a logic entity loses its originKey.
  const logicCells = r.diagrams.map(p => new Map((p.src.canvasData?.cells || [])
    .filter(c => c.shape === 'table').map(c => [c.id, c.originKey])));
  // Fresh ids, so projects born from the same template do not match unrelated items by id.
  const reduced = reduceProject(pruned, 'old');
  // A table that exists in the target takes the target's ids, so whatever points at it
  // (diagram cells, views, correlations) lands on the target's table even when it is skipped.
  const idMap = new Map();
  reduced.entities.forEach((e, i) => {
    const { match } = r.entities[i];
    if (!match) return;
    idMap.set(e.id, match.id);
    (e.fields || []).forEach((f) => {
      const tf = findByKey(match.fields, f);
      if (tf) idMap.set(f.id, tf.id);
    });
  });
  const aligned = {
    ...reduced,
    entities: swapIds(reduced.entities, idMap),
    views: swapIds(reduced.views, idMap),
    diagrams: swapIds(reduced.diagrams, idMap),
  };
  const copiedEntities = aligned.entities.filter((e, i) => r.takes(r.entities[i]));
  const merged = _mergeDataSource(target, aligned, copiedEntities.map(e => ({ ...e, group: '' })), false);

  const count = k => (target[k] || []).length;
  const replacedDicts = new Map(r.dicts.map((p, i) => [p, reduced.dicts[i]])
    .filter(([p]) => p.match && r.takes(p)).map(([p, d]) => [p.match.id, d]));
  const dicts = merged.dicts.map((d, i) => {
    if (i >= count('dicts')) return d;
    const own = target.dicts[i];
    const next = replacedDicts.get(own.id);
    return next ? { ...next, id: own.id, defKey: own.defKey } : own;
  });
  const sourceDbs = (reduced.profile.dataTypeSupports || []).map(d => d.id);
  const targetDbs = (target.profile?.dataTypeSupports || []).map(d => d.id);
  const foreignDbs = sourceDbs.filter(id => !targetDbs.includes(id));
  const mappings = extend(target.dataTypeMapping?.mappings,
    merged.dataTypeMapping.mappings.map(m => _.omit(m, foreignDbs)));
  const uiHint = extend(target.profile?.uiHint, merged.profile.uiHint);
  const result = {
    ...merged,
    profile: uiHint ? { ...target.profile, uiHint } : target.profile,
    dataTypeMapping: mappings ? { ...target.dataTypeMapping, mappings } : target.dataTypeMapping,
    domains: extend(target.domains, merged.domains),
    dicts,
    viewGroups: target.viewGroups,
  };
  const ids = {
    entities: r.entities.map((p, i) => (p.match ? p.match.id : aligned.entities[i].id)),
    dicts: r.dicts.map((p, i) => (p.match ? p.match.id : reduced.dicts[i].id)),
    views: merged.views.slice(count('views')).map(v => v.id),
    diagrams: merged.diagrams.slice(count('diagrams')).map(d => d.id),
  };
  return {
    result, reduced, logicCells, ids,
  };
};

const copyLogicEntities = (result, source, r, termIds) => {
  const leIds = new Map();
  const fieldIds = new Map();
  const copies = r.logicEntities.filter(r.takes);
  r.logicEntities.forEach(({ src, match }) => {
    leIds.set(src.id, match ? match.id : Math.uuid());
    (src.fields || []).forEach((f) => {
      const tf = match && findByKey(match.fields, f);
      fieldIds.set(f.id, tf ? tf.id : Math.uuid());
    });
  });
  if (!copies.length) return { result, leIds, fieldIds };
  const remap = refRemapper(source, result);
  const relink = relinkTerms(termIds);
  const built = copies.map(({ src, match }) => {
    const fields = (src.fields || []).map(f => relink(remap({ ...f, id: fieldIds.get(f.id) })));
    const indexes = (src.indexes || []).map(i => ({
      ...i,
      id: Math.uuid(),
      fields: (i.fields || []).map(f => ({ ...f, id: Math.uuid(), fieldDefKey: fieldIds.get(f.fieldDefKey) }))
        .filter(f => f.fieldDefKey),
    }));
    const correlations = (src.correlations || []).map(c => ({
      ...c,
      myField: fieldIds.get(c.myField),
      refEntity: leIds.get(c.refEntity),
      refField: fieldIds.get(c.refField),
    })).filter(c => c.myField && c.refEntity && c.refField);
    if (!match) {
      return {
        ..._.cloneDeep(src), id: leIds.get(src.id), fields, indexes, correlations,
      };
    }
    const byId = new Map(fields.map(f => [f.id, f]));
    const mergedFields = (match.fields || []).map(tf => (byId.has(tf.id) ? { ...tf, ...byId.get(tf.id), defKey: tf.defKey } : tf));
    const own = new Set(mergedFields.map(f => f.id));
    return {
      ...match,
      ..._.cloneDeep(_.omit(src, ['id', 'defKey'])),
      fields: mergedFields.concat(fields.filter(f => !own.has(f.id))),
      indexes,
      correlations,
    };
  });
  const replaced = new Map(built.filter((e, i) => copies[i].match).map(e => [e.id, e]));
  const added = built.filter((e, i) => !copies[i].match);
  return {
    result: {
      ...result,
      logicEntities: (result.logicEntities || []).map(e => replaced.get(e.id) || e).concat(added),
    },
    leIds,
    fieldIds,
  };
};

const finishDiagrams = (result, target, logicCells, leIds, fieldIds) => {
  const start = (target.diagrams || []).length;
  const fixPort = end => (end?.port ? { ...end, port: swapIds(end.port, fieldIds) } : end);
  return result.diagrams.map((d, i) => {
    if (i < start) return d;
    const origins = logicCells[i - start];
    const logicCellIds = new Set([...origins].filter(([, key]) => leIds.has(key)).map(([id]) => id));
    return {
      ...d,
      canvasData: {
        ...d.canvasData,
        cells: (d.canvasData?.cells || []).map((c) => {
          if (logicCellIds.has(c.id)) return { ...c, originKey: leIds.get(origins.get(c.id)) };
          if (c.shape !== 'erdRelation') return c;
          return {
            ...c,
            source: logicCellIds.has(c.source?.cell) ? fixPort(c.source) : c.source,
            target: logicCellIds.has(c.target?.cell) ? fixPort(c.target) : c.target,
          };
        }),
      },
    };
  });
};

const placeInGroups = (result, source, placements) => {
  if (!result.viewGroups) return result;
  const sourceGroups = source.viewGroups || [];
  const groupsOf = (ref, id) => sourceGroups.filter(g => (g[ref] || []).includes(id)).map(g => g.defKey);
  return {
    ...result,
    viewGroups: result.viewGroups.map(g => Object.keys(placements).reduce((group, ref) => {
      const ids = placements[ref].filter(([srcId]) => groupsOf(ref, srcId).includes(g.defKey))
        .map(([, id]) => id);
      return ids.length ? { ...group, [ref]: uniq([...(group[ref] || []), ...ids]) } : group;
    }, g)),
  };
};

const copyTerms = (result, r, termIds) => {
  if (!r.terms.length) return result;
  let glossary = [...termsOf(result)];
  r.terms.forEach(({ src, match }) => {
    const id = termIds.get(src.id);
    const content = {
      ..._.pick(src, SHARED_CONTENT_FIELDS),
      related: uniq((src.related || []).map(t => termIds.get(t)).filter(t => t && t !== id)),
    };
    if (!match) {
      glossary.push({ ...emptyTerm(), ..._.cloneDeep(content), id });
    } else if (r.replace) {
      glossary = glossary.map(t => (t.id === match.id ? touchTerm(t, { ...t, ..._.cloneDeep(content) }) : t));
    }
  });
  return { ...result, glossary };
};

const copyReportTemplates = (result, r) => {
  if (!r.reportTemplates.length) return result;
  // Materialise the defaults first, or storing one template would hide them.
  const base = {
    ...result,
    profile: { ...(result.profile || {}), reportTemplates: getReportTemplates(result, r.lang) },
  };
  return r.reportTemplates.reduce((ds, p) => saveReportTemplate(ds, {
    ..._.cloneDeep(p.src), id: Math.uuid(), defKey: p.defKey, defName: p.defName,
  }), base);
};

export const applyTransfer = (target, source, selection, { onExisting = 'skip', lang } = {}) => {
  const r = resolve(target, source, selection, { onExisting, lang });
  if (r.empty) return target;
  const termIds = termIdMap(target, source, r);
  const model = mergeModel(target, source, r, termIds);
  const logic = copyLogicEntities(model.result, source, r, termIds);
  let result = {
    ...logic.result,
    diagrams: finishDiagrams(logic.result, target, model.logicCells, logic.leIds, logic.fieldIds),
  };
  const remapView = withFields(refRemapper(model.reduced, result));
  const index = entityIndex(result);
  const copiedEntities = new Set(model.ids.entities.filter((id, i) => r.takes(r.entities[i])));
  const copiedViews = new Set(model.ids.views);
  const copiedDiagrams = new Set(model.ids.diagrams);
  result = {
    ...result,
    entities: result.entities.map(e => (copiedEntities.has(e.id) ? cleanEntity(e, index) : e)),
    views: result.views.map(v => (copiedViews.has(v.id) ? cleanView(remapView(v), index) : v)),
    diagrams: result.diagrams.map(d => (copiedDiagrams.has(d.id) ? cleanDiagram(d, index) : d)),
  };
  const copied = (pairs, ids) => pairs.map((p, i) => [p.src.id, ids[i], p])
    .filter(([, , p]) => r.takes(p)).map(([srcId, id]) => [srcId, id]);
  result = placeInGroups(result, source, {
    refEntities: copied(r.entities, model.ids.entities),
    refDicts: copied(r.dicts, model.ids.dicts),
    refViews: r.views.map((p, i) => [p.src.id, model.ids.views[i]]),
    refDiagrams: r.diagrams.map((p, i) => [p.src.id, model.ids.diagrams[i]]),
    refLogicEntities: copied(r.logicEntities, r.logicEntities.map(p => logic.leIds.get(p.src.id))),
  });
  result = copyTerms(result, r, termIds);
  return copyReportTemplates(result, r);
};
