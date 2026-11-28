// The loaded catalogs of this window, one entry per target key. Module state, no React.
//
// Why module state and not the tab: a project refresh remounts every query tab (main/index.js
// setMainId), and the catalog the user already waited for must survive it. Tabs on the same
// target share one entry, which is also what makes a DROP run in one tab mark the tree of the
// other stale: it is the same database.
//
// The surface is acquire / view / subscribe / markStale and one verb, `ask(key, request, shell)`,
// whose requests are data (Request below), so a note row can carry its own retry. The three
// calls of read.js are taken as a dependency (`setCalls`): the store is built and tested against
// fakes that answer in the types of model.js.
//
// Invariants
//   - One owner: only this module writes an entry. A view is frozen and replaced, never edited,
//     and what a change leaves alone keeps its identity (the name list memoises on it).
//   - Idempotent asks: asking for what is loading or ready does nothing, so the sidebar may ask
//     on every change for everything that is open. A load that failed is asked again only by
//     `retry`, so a failure does not loop.
//   - Lanes: `outline` (the first outline, then more schemas), `details` and `source`, at most
//     one call each per entry, so at most three JVMs per target. What is asked while a lane runs
//     waits and leaves together: details up to MAX_DETAILS, schemas in one call.
//   - Generations: a call settles only into the lane that still holds it. A refresh, a cancel
//     and an eviction empty the lanes, so a late answer never writes into a refreshed tree.
//   - Refresh happens behind what is shown: the old outline stays until the new one arrives.
//   - A run that ends while an outline is being read is remembered (`dirty`): what that read
//     brings may be older than the run, so the catalog is stale again when it arrives.
//   - Eviction: entries held by no tab are kept, the most recent KEEP_UNHELD of them, counted a
//     moment after a tab lets go; an entry of another project than the last one acquired goes
//     as soon as nobody holds it.
//   - Nothing here is written to disk: table names of a client database never reach ui_state.
//
// A call does not end with the tab: a JVM keeps reading into the module entry after an unmount,
// and the remount of a project refresh then finds it loading or ready. A call ends on cancel,
// on refresh, on eviction, or when the app goes away (the tool stops when its input ends).

import {
  CANCELLED, IDLE, LOADING, objectId, schemaKey,
} from './model';
import { detailsCall, outlineCall, sourceCall } from './read';
import { lanesOf } from './lanes';
import { KIND } from './kinds';

export const KEEP_UNHELD = 4;
export { KEEP_SOURCES } from './lanes';

/**
 * Everything a consumer can ask, as data.
 * @typedef {{type: 'outline'}
 *   | {type: 'schema', schema: string|null}
 *   | {type: 'details', ref: import('./model').ObjectRef}
 *   | {type: 'source', ref: import('./model').ObjectRef}
 *   | {type: 'retry', request: Request}      a load that failed starts again
 *   | {type: 'cancel', lane: 'outline'|'details'|'source'}
 *   | {type: 'refresh'}                      the whole target, behind what is shown
 *   | {type: 'refreshObject', ref: import('./model').ObjectRef}} Request  the details of one
 *   object are read again and its definition is forgotten
 */

/**
 * @typedef {Object} CatalogView
 * @property {string} key
 * @property {number} version           bumps on every change
 * @property {import('./target').CatalogTarget} target
 * @property {import('./model').Load<import('./model').Outline>} outline
 * @property {ReadonlyMap<string, import('./model').Load<import('./model').SchemaContents>>} schemas
 *   by schemaKey; absent = idle
 * @property {ReadonlyMap<string, import('./model').Load<import('./model').Details>>} details
 *   by objectId; absent = idle
 * @property {ReadonlyMap<string, import('./model').Load<import('./model').Source>>} sources
 * @property {boolean} stale       a run changed objects since the outline was read
 * @property {boolean} refreshing  a new outline is being read behind the one shown
 */

const LANE_NAMES = ['outline', 'details', 'source'];

/** @type {{outline: Function, details: Function, source: Function}} the calls of read.js */
let calls = { outlineCall, detailsCall, sourceCall };
const realCalls = calls;

/** Tests only: the calls the store makes, in place of read.js. */
export const setCalls = (fakes) => {
  calls = fakes;
};

/** @type {Map<string, Object>} in recency order: re-inserted on acquire */
const entries = new Map();
let lastProject = '';

// what was asked while a lane runs; each item keeps the shell it was asked with
const emptyQueue = () => ({
  outline: null, schemas: new Map(), details: new Map(), source: new Map(),
});

const freshEntry = (target, project) => ({
  key: target.key,
  project,
  holders: 0,
  view: Object.freeze({
    key: target.key,
    version: 0,
    target,
    outline: IDLE,
    schemas: new Map(),
    details: new Map(),
    sources: new Map(),
    stale: false,
    refreshing: false,
  }),
  lanes: { outline: null, details: null, source: null },
  queue: emptyQueue(),
  listeners: new Set(),
  // a run changed objects while a whole outline was being read
  dirty: false,
});

const change = (entry, patch) => {
  entry.view = Object.freeze({ ...entry.view, ...patch, version: entry.view.version + 1 });
  Array.from(entry.listeners).forEach(listener => listener());
};

const put = (map, key, load) => new Map(map).set(key, load);

/** @returns {import('./model').Failure} whatever a call threw or rejected with */
const toFailure = (e) => {
  if (e && typeof e.code === 'string' && typeof e.message === 'string') {
    return { code: e.code, message: e.message };
  }
  return { code: 'CALL_FAILED', message: `${(e && e.message) || e}` };
};

// what each lane takes, starts, settles and loses: lanes.js
const LANES = lanesOf(change, () => calls);

const pump = (entry, name) => {
  if (entry.lanes[name]) {
    return;
  }
  const lane = LANES[name];
  const taken = lane.take(entry);
  if (!taken) {
    return;
  }
  const mine = { covers: taken.covers, cancel: () => {} };
  entry.lanes[name] = mine;
  const done = (result) => {
    // a lane that was cancelled, refreshed or evicted holds another call or none by now
    if (entry.lanes[name] !== mine) {
      return;
    }
    entry.lanes[name] = null;
    if (result.failure) {
      lane.lose(entry, mine, result.failure);
    } else {
      lane.settle(entry, mine, result.answer);
    }
    pump(entry, name);
  };
  let call;
  try {
    call = lane.start(entry, taken);
  } catch (e) {
    call = { promise: Promise.reject(e), cancel: () => {} };
  }
  mine.cancel = call.cancel;
  call.promise.then(answer => done({ answer }), e => done({ failure: toFailure(e) }));
};

// Stops what a lane is doing and what waits for it: every load it covers becomes a cancel
const stopLane = (entry, name) => {
  const mine = entry.lanes[name];
  const lane = LANES[name];
  const waiting = lane.waiting(entry);
  mine && mine.cancel();
  entry.lanes[name] = null;
  const failure = { code: CANCELLED, message: '' };
  [mine, ...waiting].forEach(item => item && lane.lose(entry, item, failure));
};

const isIdle = (map, key) => !map.has(key);

// An entry that goes is told to whoever still waits on it, which then finds no view
const drop = (entry) => {
  LANE_NAMES.forEach((name) => {
    const mine = entry.lanes[name];
    entry.lanes[name] = null;
    mine && mine.cancel();
  });
  entries.delete(entry.key);
  const listeners = Array.from(entry.listeners);
  entry.listeners.clear();
  listeners.forEach(listener => listener());
};

const unheld = () => Array.from(entries.values()).filter(entry => entry.holders === 0);

const dropStrangers = () => unheld().filter(entry => entry.project !== lastProject).forEach(drop);

// Counted a moment after a tab lets go, not at once: a project refresh lets go of every tab's
// entry and takes each again in the same commit of React, and a count taken in between would
// drop catalogs that the remount is about to hold.
let trimming = false;
const trimSoon = () => {
  if (trimming) {
    return;
  }
  trimming = true;
  Promise.resolve().then(() => {
    trimming = false;
    const same = unheld().filter(entry => entry.project === lastProject);
    same.slice(0, Math.max(0, same.length - KEEP_UNHELD)).forEach(drop);
  });
};

/**
 * A tab starts showing `target`. Creates the entry when needed; never starts a call (the sidebar
 * asks when it is visible, so a folded sidebar costs no JVM).
 * @param {import('./target').CatalogTarget} target
 * @param {string} projectFile
 * @returns {() => void}   release; safe to call twice
 */
export const acquire = (target, projectFile) => {
  if (projectFile !== lastProject) {
    lastProject = projectFile;
    dropStrangers();
  }
  const entry = entries.get(target.key) || freshEntry(target, projectFile);
  entries.delete(target.key);
  entries.set(target.key, entry);
  entry.holders += 1;
  let released = false;
  return () => {
    if (!released) {
      released = true;
      entry.holders -= 1;
      dropStrangers();
      trimSoon();
    }
  };
};

/** @param {string} key @returns {CatalogView | null} */
export const view = (key) => {
  const entry = entries.get(key);
  return entry ? entry.view : null;
};

/** @param {string} key @param {() => void} listener @returns {() => void} */
export const subscribe = (key, listener) => {
  const entry = entries.get(key);
  if (!entry) {
    return () => {};
  }
  entry.listeners.add(listener);
  return () => entry.listeners.delete(listener);
};

// what a request that starts a load does, by type; each is idempotent
const STARTS = {
  outline(entry, request, shell) {
    if (entry.view.outline.status === 'idle') {
      entry.queue.outline = { shell };
      change(entry, { outline: LOADING });
      pump(entry, 'outline');
    }
  },
  schema(entry, { schema }, shell) {
    const key = schemaKey(schema);
    if (entry.view.outline.status === 'ready' && !entry.view.refreshing
      && isIdle(entry.view.schemas, key)) {
      entry.queue.schemas.set(key, { schema, shell });
      change(entry, { schemas: put(entry.view.schemas, key, LOADING) });
      pump(entry, 'outline');
    }
  },
  details(entry, { ref }, shell) {
    const id = objectId(ref);
    if (KIND[ref.kind].details && isIdle(entry.view.details, id)) {
      entry.queue.details.set(id, { id, ref, shell });
      change(entry, { details: put(entry.view.details, id, LOADING) });
      pump(entry, 'details');
    }
  },
  source(entry, { ref }, shell) {
    const id = objectId(ref);
    if (isIdle(entry.view.sources, id)) {
      entry.queue.source.set(id, { id, ref, shell });
      change(entry, { sources: put(entry.view.sources, id, LOADING) });
      pump(entry, 'source');
    }
  },
};

const withoutKey = (map, key) => {
  const copy = new Map(map);
  copy.delete(key);
  return copy;
};

const forgetIn = (entry, field, key) => {
  const load = entry.view[field].get(key);
  if (!load || load.status !== 'failed') {
    return null;
  }
  return { [field]: withoutKey(entry.view[field], key) };
};

// the load a request names, so a failed one can be forgotten and asked again
const FORGET = {
  outline: entry => (entry.view.outline.status === 'failed' ? { outline: IDLE } : null),
  schema: (entry, { schema }) => forgetIn(entry, 'schemas', schemaKey(schema)),
  details: (entry, { ref }) => forgetIn(entry, 'details', objectId(ref)),
  source: (entry, { ref }) => forgetIn(entry, 'sources', objectId(ref)),
};

const REFRESHES = {
  refresh(entry, request, shell) {
    LANE_NAMES.forEach(name => stopLane(entry, name));
    entry.queue.outline = { shell };
    change(entry, {
      refreshing: true,
      stale: false,
      outline: entry.view.outline.status === 'ready' ? entry.view.outline : LOADING,
    });
    pump(entry, 'outline');
  },
  // The details of one object are read again, and its definition is forgotten (the next opening
  // asks for it). What the outline said of its columns stays until its own details arrive.
  refreshObject(entry, request, shell) {
    const id = objectId(request.ref);
    const forget = (map) => {
      const load = map.get(id);
      return load && load.status !== 'loading' ? withoutKey(map, id) : map;
    };
    change(entry, { details: forget(entry.view.details), sources: forget(entry.view.sources) });
    STARTS.details(entry, request, shell);
  },
};

/**
 * @param {string} key
 * @param {Request} request
 * @param {import('./read').Shell} shell   read when a call starts, kept only while it waits
 */
export const ask = (key, request, shell) => {
  const entry = entries.get(key);
  if (!entry) {
    return;
  }
  if (STARTS[request.type]) {
    STARTS[request.type](entry, request, shell);
  } else if (REFRESHES[request.type]) {
    REFRESHES[request.type](entry, request, shell);
  } else if (request.type === 'cancel') {
    stopLane(entry, request.lane);
  } else if (request.type === 'retry') {
    const forget = FORGET[request.request.type];
    const patch = forget && forget(entry, request.request);
    if (patch) {
      change(entry, patch);
      ask(key, request.request, shell);
    }
  }
};

/**
 * A run on this target created, altered or dropped something. The sidebar that shows it
 * refreshes it (one that is folded or hidden does when it is shown again). While a whole outline
 * is being read, the first one or a refresh, the mark waits for it: the read may have looked
 * before the run changed anything. Ignored when the entry does not exist or nothing of it was
 * read or is being read: what is not read yet is not stale.
 * @param {string|null} key
 */
export const markStale = (key) => {
  const entry = key && entries.get(key);
  if (!entry) {
    return;
  }
  const reading = entry.lanes.outline;
  if (reading && reading.covers.first) {
    entry.dirty = true;
  } else if (entry.view.outline.status === 'ready' && !entry.view.stale) {
    change(entry, { stale: true });
  }
};

/** Tests only: forget every entry and cancel every lane. */
export const resetCatalogs = () => {
  Array.from(entries.values()).forEach(drop);
  lastProject = '';
  calls = realCalls;
};
