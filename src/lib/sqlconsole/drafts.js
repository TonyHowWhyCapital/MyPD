// The drafts of the query tabs of one project: what was typed and where it was meant to run.
// They stay beside the app's own settings, not in the project file: typing must not mark the
// project as changed, and a draft is nobody else's business when the project file is shared.
//
// One file per draft, <user data>/sql_drafts/<project>/<id>.json, readable by the owner only.
// The directory is the list. A tab writes the file of its own draft and no other, so two query
// tabs never write the same file. A draft without text is not kept. A project that has no file
// yet has no directory: its drafts last as long as the window.
//
// Draft = {id, text, connKey, database, maxRows}
//   id        '1', '2', ...: the number in the title of its tab
//   connKey   defKey of the chosen connection; '' = the default connection of the project
//   database  '' = the database of the connection's address
//   maxRows   one of MAX_ROWS_CHOICES

import fs from 'fs';
import path from 'path';
import { DEFAULT_MAX_ROWS, MAX_ROWS_CHOICES } from './model';

const ID = /^[1-9]\d{0,8}$/;
const FILE = /^([1-9]\d{0,8})\.json$/;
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

// Whether a project without a file has query text that exists nowhere but here. The window
// asks about it before it closes, whichever page is shown: the tab that typed it may be gone.
export const memoryDraftsHeld = () => memory.size > 0;

const inMemory = () => ({
  ids: () => Array.from(memory.keys()).sort((a, b) => a - b),
  read: id => memory.get(`${id}`) || emptyDraft(id),
  write: (draft) => {
    const d = draftOf(draft && draft.id, draft);
    if (ID.test(d.id) && d.text.trim()) {
      memory.set(d.id, d);
    } else {
      memory.delete(d.id);
    }
  },
});

// dir: of draftDir. -> {ids, read, write}
//   ids()        the drafts that are kept, by number: ['1', '3']
//   read(id)     the draft, or an empty one when there is none or its file cannot be read
//   write(draft) the whole draft, through a temporary file renamed into place; a draft without
//                text removes its file. Never throws: a draft that could not be saved must not
//                stop the typing.
export const openDrafts = (dir) => {
  if (!dir) {
    return inMemory();
  }
  const fileOf = id => path.join(dir, `${id}.json`);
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
        return ID.test(`${id}`) ? draftOf(id, JSON.parse(fs.readFileSync(fileOf(id), 'utf8')))
          : emptyDraft(id);
      } catch (e) {
        return emptyDraft(id);
      }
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
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const temp = `${fileOf(d.id)}.tmp`;
        fs.writeFileSync(temp, JSON.stringify(d), { mode: 0o600 });
        fs.renameSync(temp, fileOf(d.id));
      } catch (e) {
        // not there to remove, or the disk refused: the draft stays in the tab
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
