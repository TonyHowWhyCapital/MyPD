// A database keeps one remark per table or column, the model keeps a display name and a
// comment. This file is the single rule for going both ways. No dom or react imports,
// utils.js runs it inside the worker.
//
// The separator setting is a set of characters: each one of them separates the name from
// the comment (",| " is a comma, a bar and a space). Remarks are joined with the first one.
export const DEFAULT_SEPARATOR = ';';

export const remarkSetting = (dataSource) => {
  const sql = (dataSource && dataSource.profile && dataSource.profile.sql) || {};
  return {
    split: sql.remarkSplit !== false,
    separator: sql.remarkSeparator || DEFAULT_SEPARATOR,
  };
};

// Only the first separator splits, so the comment may contain the others. Separators that
// follow it at once ("name, comment", "name -- comment") belong to the split.
export const splitRemark = (remark, setting) => {
  const text = (remark || '').trim();
  const { split, separator } = setting || remarkSetting();
  const separators = Array.from(separator || DEFAULT_SEPARATOR);
  const at = split ? Array.from(text).findIndex(c => separators.includes(c)) : -1;
  if (at < 0) {
    return { defName: text, comment: '' };
  }
  const chars = Array.from(text);
  let rest = at + 1;
  while (rest < chars.length && (separators.includes(chars[rest]) || /\s/.test(chars[rest]))) {
    rest += 1;
  }
  return { defName: chars.slice(0, at).join('').trim(), comment: chars.slice(rest).join('').trim() };
};

// The reverse engine returns the whole remark as defName. An explicit comment wins.
export const namedByRemark = (data, setting, comment) => {
  const parts = splitRemark(data && data.defName, setting);
  return { defName: parts.defName, comment: comment || (data && data.comment) || parts.comment };
};

// A PDM keeps the remark of a table or column in Comment. Only a comment that holds both
// a name and a rest is split, so a plain comment keeps the name the file gave it.
const commentParts = (o, separator) => {
  const parts = splitRemark(o && o.comment, { split: true, separator });
  return parts.defName && parts.comment ? parts : null;
};

export const hasSplittableComment = (entities, { separator } = remarkSetting()) => (entities || [])
  .some(e => commentParts(e, separator) || (e.fields || []).some(f => commentParts(f, separator)));

export const namedByComment = (entities, { separator } = remarkSetting()) => {
  const named = o => ({ ...o, ...commentParts(o, separator) });
  return (entities || []).map(e => ({ ...named(e), fields: (e.fields || []).map(named) }));
};

const blank = v => v === undefined || v === null || /^\s*$/.test(`${v}`);

export const joinRemark = (defName, comment, separator = DEFAULT_SEPARATOR) => {
  if (blank(comment) || comment === defName) {
    return blank(defName) ? '' : defName;
  }
  // of several separators the first one is written
  return blank(defName) ? comment : `${defName}${Array.from(separator || DEFAULT_SEPARATOR)[0]}${comment}`;
};

// One row per checkbox in the settings page. A preset may cover several characters.
export const SEPARATOR_PRESETS = [
  { key: 'semicolon', chars: ';' },
  { key: 'comma', chars: ',' },
  { key: 'bar', chars: '|' },
  { key: 'colon', chars: ':' },
  // half-width and full-width space
  { key: 'space', chars: ' \u3000' },
];

const isBlankChar = c => /\s/.test(c);

// A preset is checked when the string holds any of its characters. Custom keeps the other
// non-whitespace characters. join is the first character, the one a DDL writes.
export const parseSeparator = (separator) => {
  const chars = Array.from(separator || DEFAULT_SEPARATOR);
  const covered = SEPARATOR_PRESETS.reduce((all, p) => all.concat(Array.from(p.chars)), []);
  return {
    presets: SEPARATOR_PRESETS.filter(p => Array.from(p.chars).some(c => chars.includes(c))).map(p => p.key),
    custom: Array.from(new Set(chars.filter(c => !covered.includes(c) && !isBlankChar(c)))).join(''),
    join: chars[0],
  };
};

export const buildSeparator = ({ presets = [], custom = '', join } = {}) => {
  const fromPresets = SEPARATOR_PRESETS.filter(p => presets.includes(p.key))
    .reduce((all, p) => all.concat(Array.from(p.chars)), []);
  const extra = Array.from(custom || '').filter(c => !isBlankChar(c));
  const chars = Array.from(new Set(fromPresets.concat(extra)));
  if (chars.length === 0) {
    return DEFAULT_SEPARATOR;
  }
  const first = chars.includes(join) ? join : chars[0];
  return [first].concat(chars.filter(c => c !== first)).join('');
};
