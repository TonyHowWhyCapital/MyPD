import './Math';

export const TERM_STATUS = ['draft', 'approved', 'retired'];

// name of the column in `headers` and of the property of a field that holds the manual links
export const GLOSSARY_KEY = 'glossaryRefs';
export const GLOSSARY_IGNORE_KEY = 'glossaryIgnore';

export const emptyTerm = () => ({
  id: Math.uuid(),
  defName: '',
  english: '',
  synonyms: '',
  definition: '',
  examples: '',
  source: '',
  status: 'draft',
  groups: [],
  related: [],
});

// What a shared glossary file carries. `groups` is left out: view group ids differ per project.
export const SHARED_CONTENT_FIELDS = ['defName', 'english', 'synonyms', 'definition', 'examples',
  'source', 'status', 'related'];

const contentOf = (term, field) => {
  if (field === 'related') return Array.isArray(term.related) ? term.related : [];
  if (field === 'status') return term.status || 'draft';
  return term[field] === undefined || term[field] === null ? '' : term[field];
};

export const sharedContentChanged = (a, b) => !!a.shared !== !!b.shared
  || SHARED_CONTENT_FIELDS
    .some(f => JSON.stringify(contentOf(a, f)) !== JSON.stringify(contentOf(b, f)));

// The one place that stamps `updatedAt`: every edit of a term goes through it.
export const touchTerm = (prev, next, now = new Date().toISOString()) => (
  sharedContentChanged(prev, next) ? { ...next, updatedAt: now } : next);

export const splitList = str => (typeof str === 'string' ? str : '')
  .split(/[,，、;；\n\r]+/)
  .map(s => s.trim())
  .filter(Boolean);

const MIN_ALIAS = 2;

export const aliasesOf = (term) => {
  const seen = new Set();
  return [term.defName || '', ...splitList(term.english), ...splitList(term.synonyms)]
    .map(a => a.trim())
    .filter((a) => {
      if (a.length < MIN_ALIAS) return false;
      const key = a.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};

const PLAIN_ASCII = /^[A-Za-z0-9 ]+$/;
const isAsciiAlnum = ch => !!ch && /[A-Za-z0-9]/.test(ch);

// Splits camelCase, PascalCase, acronym runs, digits and separators; non-ASCII text is a separator.
export const tokenize = str => (str || '')
  .replace(/[^A-Za-z0-9]+/g, ' ')
  .match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g)
  ?.map(t => t.toLowerCase()) || [];

const isAscii = str => /^[\x20-\x7e]+$/.test(str);

const addTo = (map, key, value) => {
  const list = map.get(key);
  if (list) {
    list.push(value);
  } else {
    map.set(key, [value]);
  }
};

// Built once per terms array. Text aliases are indexed by their first two characters and
// key aliases by their first token, so a field costs a scan of its own text, not a pass over
// every term.
export const buildMatcher = (terms) => {
  const list = Array.isArray(terms) ? terms : [];
  const ids = new Set();
  const byId = new Map();
  const order = new Map();
  const textIndex = new Map();
  const keyIndex = new Map();
  list.forEach((term, i) => {
    if (!term || !term.id) return;
    ids.add(term.id);
    byId.set(term.id, term);
    order.set(term.id, i);
    if (term.status === 'retired') return;
    aliasesOf(term).forEach((alias) => {
      const lower = alias.toLowerCase();
      addTo(textIndex, lower.slice(0, 2), {
        termId: term.id,
        lower,
        bounded: PLAIN_ASCII.test(alias),
      });
      if (isAscii(alias)) {
        const tokens = tokenize(alias);
        if (tokens.length) addTo(keyIndex, tokens[0], { termId: term.id, tokens });
      }
    });
  });
  return {
    ids, byId, order, textIndex, keyIndex,
  };
};

const matchText = (text, matcher, via, found) => {
  if (!text) return;
  const lower = text.toLowerCase();
  for (let i = 0; i < lower.length - 1; i += 1) {
    const candidates = matcher.textIndex.get(lower.substr(i, 2));
    if (candidates) {
      for (let c = 0; c < candidates.length; c += 1) {
        const { termId, lower: alias, bounded } = candidates[c];
        const end = i + alias.length;
        if (lower.startsWith(alias, i)
          && (!bounded || (!isAsciiAlnum(lower[i - 1]) && !isAsciiAlnum(lower[end])))) {
          addTo(found, termId, via);
        }
      }
    }
  }
};

const matchKey = (key, matcher, found) => {
  const tokens = tokenize(key);
  tokens.forEach((token, i) => {
    const candidates = matcher.keyIndex.get(token);
    if (candidates) {
      candidates.forEach(({ termId, tokens: aliasTokens }) => {
        if (aliasTokens.every((t, k) => tokens[i + k] === t)) addTo(found, termId, 'defKey');
      });
    }
  });
};

const autoMatches = (field, matcher) => {
  const found = new Map();
  matchText(field.defName, matcher, 'defName', found);
  matchText(field.comment, matcher, 'comment', found);
  matchKey(field.defKey, matcher, found);
  return found;
};

const uniq = list => list.filter((v, i) => list.indexOf(v) === i);

export const fieldTerms = (field, matcher, terms) => {
  const m = matcher || buildMatcher(terms);
  const refs = Array.isArray(field[GLOSSARY_KEY]) ? field[GLOSSARY_KEY] : [];
  const ignored = field[GLOSSARY_IGNORE_KEY];
  const ignore = new Set(Array.isArray(ignored) ? ignored : []);
  const auto = autoMatches(field, m);
  const result = [];
  uniq(refs).filter(id => m.ids.has(id)).forEach((termId) => {
    result.push({
      termId,
      manual: true,
      auto: auto.has(termId),
      ignored: auto.has(termId) && ignore.has(termId),
      via: uniq(auto.get(termId) || []),
    });
  });
  [...auto.keys()]
    .filter(id => !refs.includes(id))
    .sort((a, b) => m.order.get(a) - m.order.get(b))
    .forEach((termId) => {
      result.push({
        termId,
        manual: false,
        auto: true,
        ignored: ignore.has(termId),
        via: uniq(auto.get(termId)),
      });
    });
  return result;
};

// what a grid shows of a field: the manual links and the automatic matches not excluded
export const shownTerms = (field, matcher) => fieldTerms(field, matcher)
  .filter(i => i.manual || !i.ignored);

export const termsText = (field, matcher) => shownTerms(field, matcher)
  .map(i => matcher.byId.get(i.termId).defName).join('、');

const ENTITY_TYPES = [['entities', 'entity'], ['logicEntities', 'logicEntity']];

export const termUsage = (dataSource, matcher) => {
  const usage = new Map();
  ENTITY_TYPES.forEach(([prop, entityType]) => {
    ((dataSource && dataSource[prop]) || []).forEach((entity) => {
      (entity.fields || []).forEach((field) => {
        fieldTerms(field, matcher).forEach((item) => {
          const auto = item.auto && !item.ignored;
          if (!item.manual && !auto) return;
          addTo(usage, item.termId, {
            entityId: entity.id,
            entityType,
            entityDefKey: entity.defKey,
            entityDefName: entity.defName,
            fieldId: field.id,
            fieldDefKey: field.defKey,
            fieldDefName: field.defName,
            manual: item.manual,
            auto,
            via: item.via,
          });
        });
      });
    });
  });
  return usage;
};

const without = (list, ids) => (Array.isArray(list) ? list.filter(id => !ids.has(id)) : list);

const cleanField = (field, ids) => {
  const dirty = (field.glossaryRefs || []).some(id => ids.has(id))
    || (field.glossaryIgnore || []).some(id => ids.has(id));
  if (!dirty) return field;
  return {
    ...field,
    glossaryRefs: without(field.glossaryRefs, ids),
    glossaryIgnore: without(field.glossaryIgnore, ids),
  };
};

const cleanEntities = (entities, ids) => (entities || []).map((entity) => {
  const fields = (entity.fields || []).map(f => cleanField(f, ids));
  return fields.some((f, i) => f !== entity.fields[i]) ? { ...entity, fields } : entity;
});

export const removeTermRefs = (dataSource, termIds) => {
  const ids = new Set(termIds);
  const next = {
    ...dataSource,
    entities: cleanEntities(dataSource.entities, ids),
    logicEntities: cleanEntities(dataSource.logicEntities, ids),
  };
  if (!dataSource.entities) delete next.entities;
  if (!dataSource.logicEntities) delete next.logicEntities;
  if (dataSource.glossary) {
    next.glossary = dataSource.glossary.map(t => (
      (t.related || []).some(id => ids.has(id)) ? { ...t, related: without(t.related, ids) } : t));
  }
  return next;
};

export const termsOf = dataSource => (dataSource && dataSource.glossary) || [];

// -> '' when `name` may be the name of term `id`, else 'empty' or 'repeat'
export const validateTermName = (terms, id, name) => {
  const trimmed = (name || '').trim();
  if (!trimmed) return 'empty';
  const lower = trimmed.toLowerCase();
  return terms.some(t => t.id !== id && (t.defName || '').trim().toLowerCase() === lower) ? 'repeat' : '';
};

export const uniqueTermName = (terms, base) => {
  let name = base;
  for (let n = 2; validateTermName(terms, '', name); n += 1) {
    name = `${base}${n}`;
  }
  return name;
};

export const addTerm = (dataSource, term) => ({
  ...dataSource,
  glossary: [...termsOf(dataSource), term],
});

export const deleteTerms = (dataSource, termIds) => {
  const ids = new Set(termIds);
  const cleaned = removeTermRefs(dataSource, termIds);
  return { ...cleaned, glossary: termsOf(cleaned).filter(t => !ids.has(t.id)) };
};
