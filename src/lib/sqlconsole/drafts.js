// The drafts of the query tabs of one project: what was typed and where it was meant to run.
// They stay beside the app's own settings, not in the project file: typing must not mark the
// project as changed, and a draft is nobody else's business when the project file is shared.
//
// The directory <user data>/sql_drafts/<project>/ holds, readable by the owner only:
//   <id>.json    one file per draft. The numbered files are the list. A tab writes the file of
//                its own draft and no other, so two query tabs never write the same file. A draft
//                without text is not kept.
//   target.json  where the query tab last in front points. A tab with no kept draft starts there,
//                so a choice outlives a draft that was never typed in or was emptied. Only the
//                tab in front writes it.
// A project that has no file yet has no directory: its drafts and its target last as long as the
// window.
//
// Draft = {id, text, connKey, database, maxRows}
//   id        '1', '2', ...: the number in the title of its tab
//   connKey   defKey of the chosen connection; '' = the default connection of the project
//   database  '' = the database of the connection's address
//   maxRows   one of MAX_ROWS_CHOICES
// Target = {connKey, database} of a draft; both '' = nothing remembered. No user name, no
// password, no address.

import fs from 'fs';
import path from 'path';
import { DEFAULT_MAX_ROWS, MAX_ROWS_CHOICES } from './model';

const ID = /^[1-9]\d{0,8}$/;
const FILE = /^([1-9]\d{0,8})\.json$/;
const TARGET = 'target.json';
const NAME_LENGTH = 40;

export const emptyDraft = id => ({
  id: `${id}`, text: '', connKey: '', database: '', maxRows: DEFAULT_MAX_ROWS,
});

const text = v => (typeof v === 'string' ? v : '');

// What was read or is about to be written, field by field
const draftOf = (id, data) => {
  const d = data && typeof data === 'object' ? data : {};
  return {
    id: `${id}`,
    text: text(d.text),
    connKey: text(d.connKey),
    database: text(d.database),
    maxRows: MAX_ROWS_CHOICES.includes(d.maxRows) ? d.maxRows : DEFAULT_MAX_ROWS,
  };
};

const NOWHERE = { connKey: '', database: '' };

const targetOf = (data) => {
  const d = data && typeof data === 'object' ? data : {};
  return { connKey: text(d.connKey), database: text(d.database) };
};

const sameTarget = (a, b) => a.connKey === b.connKey && a.database === b.database;

const fnv1a = (s) => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    hash = Math.imul(hash ^ s.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

// Where the drafts of a project are; '' for a project that has no file yet.
// The name of the file is there to be recognised, the hash of its whole path tells two
// projects of one name apart.
export const draftDir = (userDataDir, projectFile) => {
  if (!userDataDir || !projectFile) {
    return '';
  }
  const whole = path.resolve(`${projectFile}`);
  // Windows does not tell the letter case of a path apart
  const same = process.platform === 'win32' ? whole.toLowerCase() : whole;
  const name = path.basename(whole).replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9\u0080-\uffff]/g, '_')
    .slice(0, NAME_LENGTH);
  return path.join(userDataDir, 'sql_drafts', `${name}-${fnv1a(same)}`);
};

const memory = new Map();
let memoryTarget = NOWHERE;

// Whether a project without a file has query text that exists nowhere but here. The window
// asks about it before it closes, whichever page is shown: the tab that typed it may be gone.
export const memoryDraftsHeld = () => memory.size > 0;

const inMemory = () => ({
  ids: () => Array.from(memory.keys()).sort((a, b) => a - b),
  read: id => memory.get(`${id}`) || { ...emptyDraft(id), ...memoryTarget },
  write: (draft) => {
    const d = draftOf(draft && draft.id, draft);
    if (ID.test(d.id) && d.text.trim()) {
      memory.set(d.id, d);
    } else {
      memory.delete(d.id);
    }
  },
  target: () => memoryTarget,
  point: (target) => {
    memoryTarget = targetOf(target);
  },
});

// dir: of draftDir. -> {ids, read, write, target, point}
//   ids()          the drafts that are kept, by number: ['1', '3']
//   read(id)       the draft, or when there is none or its file cannot be read an empty one that
//                  points where target() does
//   write(draft)   the whole draft, through a temporary file renamed into place; a draft without
//                  text removes its file. Never throws: a draft that could not be saved must not
//                  stop the typing.
//   target()       the Target remembered; NOWHERE when there is none or it cannot be read
//   point(target)  remembers it, written as a draft is; NOWHERE removes the file. Pointing where
//                  it already points writes nothing, so going from tab to tab does not touch the
//                  disk. Never throws.
export const openDrafts = (dir) => {
  if (!dir) {
    return inMemory();
  }
  const fileOf = id => path.join(dir, `${id}.json`);
  const keep = (file, data) => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(temp, file);
  };
  const target = () => {
    try {
      return targetOf(JSON.parse(fs.readFileSync(path.join(dir, TARGET), 'utf8')));
    } catch (e) {
      return NOWHERE;
    }
  };
  return {
    ids: () => {
      try {
        return fs.readdirSync(dir).map(name => (FILE.exec(name) || [])[1]).filter(id => id)
          .sort((a, b) => a - b);
      } catch (e) {
        return [];
      }
    },
    read: (id) => {
      try {
        if (ID.test(`${id}`)) {
          return draftOf(id, JSON.parse(fs.readFileSync(fileOf(id), 'utf8')));
        }
      } catch (e) {
        // none kept, or not readable: a new draft
      }
      return { ...emptyDraft(id), ...target() };
    },
    write: (draft) => {
      const d = draftOf(draft && draft.id, draft);
      if (!ID.test(d.id)) {
        return;
      }
      try {
        if (!d.text.trim()) {
          fs.unlinkSync(fileOf(d.id));
          return;
        }
        keep(fileOf(d.id), d);
      } catch (e) {
        // not there to remove, or the disk refused: the draft stays in the tab
      }
    },
    target,
    point: (to) => {
      const t = targetOf(to);
      if (sameTarget(t, target())) {
        return;
      }
      try {
        if (sameTarget(t, NOWHERE)) {
          fs.unlinkSync(path.join(dir, TARGET));
        } else {
          keep(path.join(dir, TARGET), t);
        }
      } catch (e) {
        // the disk refused: the next tab starts where the connection points
      }
    },
  };
};

// The draft the toolbar button opens: the lowest numbered one that is kept and has no tab, so
// a query that was closed comes back with its text; else the lowest number without a tab.
export const draftToOpen = (kept, open) => {
  const taken = open.map(id => `${id}`);
  const closed = kept.map(id => `${id}`).filter(id => !taken.includes(id)).sort((a, b) => a - b)[0];
  if (closed) {
    return closed;
  }
  let n = 1;
  while (taken.includes(`${n}`)) {
    n += 1;
  }
  return `${n}`;
};
