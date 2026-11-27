import fs from 'fs';
import path from 'path';
import { syncGlossary, applyRemap } from './glossary_sync';

export const SHARED_TYPE = 'mypd-glossary';
export const SHARED_VERSION = 1;
export const SHARED_SUFFIX = '.glossary.json';

// The file that `link` points at on this machine: the path relative to the project file first,
// since an absolute path is the one that goes stale on another machine.
export const resolveSharedPath = (projectPath, link) => {
  const candidates = [];
  if (link && link.relPath && projectPath) {
    candidates.push({ path: path.resolve(path.dirname(projectPath), link.relPath), via: 'relPath' });
  }
  if (link && link.path) {
    candidates.push({ path: link.path, via: 'path' });
  }
  const found = candidates.find(c => fs.existsSync(c.path));
  if (found) return { ...found, found: true };
  return { path: candidates.length ? candidates[candidates.length - 1].path : '', via: '', found: false };
};

const isTermList = list => Array.isArray(list)
  && list.every(t => t && typeof t === 'object' && typeof t.id === 'string' && t.id
    && typeof t.defName === 'string');

export const parseSharedGlossary = (text) => {
  let data;
  try {
    const str = String(text);
    data = JSON.parse(str.charCodeAt(0) === 0xFEFF ? str.slice(1) : str);
  } catch (e) {
    return { ok: false, reason: 'invalid' };
  }
  if (!data || data.type !== SHARED_TYPE || !isTermList(data.terms)
    || (typeof data.version === 'number' && data.version > SHARED_VERSION)) {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: true, terms: data.terms };
};

export const readSharedGlossary = (file) => {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return { ok: false, reason: e && e.code === 'ENOENT' ? 'missing' : 'unreadable', error: e };
  }
  return parseSharedGlossary(text);
};

const byName = (a, b) => {
  if (a.defName !== b.defName) return a.defName < b.defName ? -1 : 1;
  return a.id < b.id ? -1 : 1;
};

export const serializeSharedGlossary = terms => `${JSON.stringify({
  type: SHARED_TYPE,
  version: SHARED_VERSION,
  terms: [...terms].sort(byName),
}, null, 2)}\n`;

// Writes beside the target and renames, so a crash never leaves half a file
export const writeSharedGlossary = (file, terms) => {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temp, serializeSharedGlossary(terms));
    fs.renameSync(temp, file);
  } catch (e) {
    try {
      fs.unlinkSync(temp);
    } catch (ignore) {
      // the temp file was never created
    }
    throw e;
  }
};

// Text for a "create a shared glossary" dialog. A file that already is a glossary is kept as it
// is, anything else is refused, so choosing an existing file never destroys it.
export const newSharedGlossaryText = (file) => {
  if (!fs.existsSync(file)) return serializeSharedGlossary([]);
  const read = readSharedGlossary(file);
  if (!read.ok) throw new Error(read.reason);
  return fs.readFileSync(file, 'utf8');
};

const sameTerms = (a, b) => JSON.stringify([...a].sort(byName))
  === JSON.stringify([...b].sort(byName));

const relativeTo = (projectPath, file) => {
  if (!projectPath) return '';
  const rel = path.relative(path.dirname(projectPath), file);
  return path.isAbsolute(rel) ? '' : rel;
};

const nextLink = (link, file, projectPath, synced) => {
  const next = { ...link, path: file, synced };
  const rel = relativeTo(projectPath, file);
  if (rel) next.relPath = rel;
  else delete next.relPath;
  return next;
};

const MAX_ROUNDS = 3;

// -> {dataSource, report, status: 'synced'|'missing'|'invalid'|'unlinked'|'error', path, reason?}
// A file that cannot be used leaves `dataSource` as it came. `write: false` only computes.
export const syncProjectGlossary = (dataSource, projectPath, { write = true, now } = {}) => {
  const link = dataSource && dataSource.glossaryLink;
  if (!link) return { dataSource, report: null, status: 'unlinked' };
  const resolved = resolveSharedPath(projectPath, link);
  if (!resolved.found) {
    return {
      dataSource, report: null, status: 'missing', path: resolved.path,
    };
  }
  const file = resolved.path;
  const fail = (read) => {
    const invalid = read.reason === 'invalid';
    return {
      dataSource, report: null, status: invalid ? 'invalid' : 'error', path: file, reason: read.reason,
    };
  };
  const attempt = (read, round) => {
    if (round >= MAX_ROUNDS) {
      return {
        dataSource, report: null, status: 'error', path: file, reason: 'busy',
      };
    }
    const result = syncGlossary({
      terms: dataSource.glossary || [], synced: link.synced, fileTerms: read.terms, now,
    });
    if (!write) {
      return {
        dataSource, report: result.report, status: 'synced', path: file,
      };
    }
    if (result.report.fileChanged) {
      const again = readSharedGlossary(file);
      if (!again.ok) return fail(again);
      if (!sameTerms(again.terms, read.terms)) return attempt(again, round + 1);
      try {
        writeSharedGlossary(file, result.fileTerms);
      } catch (e) {
        return {
          dataSource, report: null, status: 'error', path: file, reason: 'write', error: e,
        };
      }
    }
    const linkValue = nextLink(link, file, projectPath, result.synced);
    if (!result.report.projectChanged && JSON.stringify(linkValue) === JSON.stringify(link)) {
      return {
        dataSource, report: result.report, status: 'synced', path: file,
      };
    }
    const next = { ...dataSource, glossaryLink: linkValue };
    if (result.report.projectChanged) next.glossary = result.terms;
    return {
      dataSource: applyRemap(next, result.remap), report: result.report, status: 'synced', path: file,
    };
  };
  const first = readSharedGlossary(file);
  return first.ok ? attempt(first, 0) : fail(first);
};
