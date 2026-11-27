import langs from '../lang';
import {
  emptyTerm, splitList, TERM_STATUS, termsOf, touchTerm,
} from './glossary';

// Terms from the rows of a spreadsheet: the first row names the columns, in Simplified
// Chinese, Traditional Chinese or English. Rows are merged into the glossary by name.

export const COLUMNS = ['defName', 'english', 'synonyms', 'definition', 'examples', 'source',
  'status', 'groups', 'related', 'scope'];

const EXTRA_TITLES = {
  english: ['英文', '缩写', '縮寫', 'english', 'abbreviation'],
  groups: ['主题领域', '主題領域', 'subjectarea'],
  related: ['related'],
  defName: ['term'],
  source: ['source', 'owner'],
};

const SCOPE_EXTRA = { shared: ['shared'], project: ['project', 'project-only', 'projectonly'] };

const normalize = title => String(title || '').toLowerCase().replace(/\s+/g, '').replace(/／/g, '/');

const titlesOf = column => [
  ...Object.keys(langs).map(lang => langs[lang].glossary.field[column]),
  ...(EXTRA_TITLES[column] || []),
].map(normalize);

const STATUS_NAMES = TERM_STATUS.reduce((all, status) => {
  [status, ...Object.keys(langs).map(lang => langs[lang].glossary.status[status])]
    .forEach(name => all.set(normalize(name), status));
  return all;
}, new Map());

const SCOPE_NAMES = ['shared', 'project'].reduce((all, scope) => {
  [...Object.keys(langs).map(lang => langs[lang].glossary.scope[scope]), ...SCOPE_EXTRA[scope]]
    .forEach(name => all.set(normalize(name), scope));
  return all;
}, new Map());

// -> {column: index of the column in the sheet}
export const mapColumns = (headerRow) => {
  const found = {};
  (headerRow || []).forEach((title, index) => {
    const column = COLUMNS.find(c => !(c in found) && titlesOf(c).includes(normalize(title)));
    if (column) {
      found[column] = index;
    }
  });
  return found;
};

// `label` names a column in the language of the interface
export const templateMatrix = label => [COLUMNS.map(label)];

const cellOf = (row, columns, name) => (name in columns ? String(row[columns[name]] || '').trim() : '');

const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

// -> {glossary, added, updated, skipped, notes}: `notes` are {code, row, name?} for the
// report of the import (row numbers are those of the sheet, the header being row 1).
export const importTerms = (rows, dataSource, now) => {
  const columns = mapColumns(rows[0]);
  if (!('defName' in columns)) {
    return { error: 'noHeader' };
  }
  const groups = dataSource.viewGroups || [];
  const glossary = [...termsOf(dataSource)];
  const byName = new Map(glossary.map((t, i) => [normalize(t.defName), i]));
  const seen = new Set();
  const notes = [];
  const pendingRelated = [];
  let added = 0;
  let updated = 0;
  let skipped = 0;
  const skip = (row, code) => {
    skipped += 1;
    notes.push({ code, row });
  };
  rows.slice(1).forEach((cells, offset) => {
    const row = offset + 2;
    if (!cells.some(c => String(c || '').trim())) {
      return;
    }
    const name = cellOf(cells, columns, 'defName');
    const key = normalize(name);
    if (!name) {
      skip(row, 'emptyName');
      return;
    }
    if (seen.has(key)) {
      skip(row, 'duplicate');
      return;
    }
    seen.add(key);
    const at = byName.get(key);
    const base = at === undefined ? emptyTerm() : glossary[at];
    const patch = {};
    ['english', 'synonyms', 'definition', 'examples', 'source'].forEach((column) => {
      const value = cellOf(cells, columns, column);
      if (value) {
        patch[column] = value;
      }
    });
    const statusText = cellOf(cells, columns, 'status');
    if (statusText) {
      const status = STATUS_NAMES.get(normalize(statusText));
      if (status) {
        patch.status = status;
      } else {
        notes.push({ code: 'unknownStatus', row, name: statusText });
        if (at === undefined) {
          patch.status = 'draft';
        }
      }
    }
    const scopeText = cellOf(cells, columns, 'scope');
    if (scopeText) {
      const scope = SCOPE_NAMES.get(normalize(scopeText));
      if (!scope) {
        notes.push({ code: 'unknownScope', row, name: scopeText });
      } else if (scope === 'shared' && !dataSource.glossaryLink) {
        notes.push({ code: 'needLink', row });
      } else {
        patch.shared = scope === 'shared';
      }
    }
    const groupNames = splitList(cellOf(cells, columns, 'groups'));
    if (groupNames.length) {
      const ids = [];
      groupNames.forEach((g) => {
        const wanted = normalize(g);
        const found = groups
          .find(v => [v.defName, v.defKey].some(n => n && normalize(n) === wanted));
        if (found) {
          ids.push(found.id);
        } else {
          notes.push({ code: 'unknownGroup', row, name: g });
        }
      });
      if (ids.length) {
        patch.groups = [...new Set(ids)];
      }
    }
    const next = touchTerm(
      base, { ...base, defName: at === undefined ? name : base.defName, ...patch }, now,
    );
    const changed = at === undefined || Object.keys(patch).some((k) => {
      if (k === 'shared') return patch.shared !== !!base.shared;
      return Array.isArray(patch[k]) ? !sameList(patch[k], base[k] || []) : patch[k] !== base[k];
    });
    const relatedNames = splitList(cellOf(cells, columns, 'related'));
    if (relatedNames.length) {
      pendingRelated.push({ row, id: next.id, names: relatedNames });
    }
    if (at === undefined) {
      byName.set(key, glossary.length);
      glossary.push(next);
      added += 1;
    } else if (changed || relatedNames.length) {
      glossary[at] = next;
      updated += 1;
    } else {
      skip(row, 'unchanged');
    }
  });
  pendingRelated.forEach(({ row, id, names }) => {
    const at = glossary.findIndex(t => t.id === id);
    const ids = [];
    names.forEach((n) => {
      const found = byName.get(normalize(n));
      if (found === undefined || glossary[found].id === id) {
        notes.push({ code: 'unknownRelated', row, name: n });
      } else {
        ids.push(glossary[found].id);
      }
    });
    if (ids.length) {
      glossary[at] = touchTerm(glossary[at], { ...glossary[at], related: [...new Set(ids)] }, now);
    }
  });
  return {
    glossary, added, updated, skipped, notes,
  };
};
