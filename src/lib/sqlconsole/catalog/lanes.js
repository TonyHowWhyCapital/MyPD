// The three lanes of the catalog store as a table: what each starts, and what its answer, its
// failure and a cancel do to the view. Its own file so that store.js is the store and this is
// the part that knows the three calls. Nothing here keeps state: the entries are the store's.

import {
  CANCELLED, LOADING, failed, objectId, ready, schemaKey,
} from './model';
import { MAX_DETAILS } from './read';

// a definition can be a megabyte; the oldest go first
export const KEEP_SOURCES = 20;

const put = (map, key, load) => new Map(map).set(key, load);

// What each lane starts, and what its answer, its failure and a cancel do to the view. `take`
// empties the queue into one call and says what the call covers, `waiting` empties it into what
// a cancel gives up, `start` makes the call, and `settle(entry, lane, answer)` and
// `lose(entry, lane, failure)` write the view. `pump` and `stopLane` below are the same for every
// lane.
/**
 * @param {(entry: Object, patch: Object) => void} change   the store's one way to write a view
 * @param {() => {outlineCall: Function, detailsCall: Function, sourceCall: Function}} calls
 *   the calls in use now (tests put fakes in their place)
 */
export const lanesOf = (change, calls) => ({
  outline: {
    take(entry) {
      const { queue, view } = entry;
      if (queue.outline) {
        const first = queue.outline;
        queue.outline = null;
        return { shell: first.shell, covers: { first: true, schemas: null } };
      }
      if (queue.schemas.size > 0 && view.outline.status === 'ready') {
        const items = Array.from(queue.schemas.values());
        queue.schemas = new Map();
        return {
          shell: items[0].shell,
          covers: { first: false, schemas: items.map(i => i.schema) },
        };
      }
      return null;
    },
    waiting(entry) {
      const { queue } = entry;
      const found = [];
      queue.outline && found.push({ covers: { first: true, schemas: null } });
      queue.schemas.size > 0 && found.push({
        covers: { first: false, schemas: Array.from(queue.schemas.values()).map(i => i.schema) },
      });
      entry.queue = { ...queue, outline: null, schemas: new Map() };
      return found;
    },
    start: (entry, { shell, covers }) => calls().outlineCall(
      shell, entry.view.target, covers.schemas),
    settle(entry, { covers }, answer) {
      const schemas = new Map(covers.first ? [] : entry.view.schemas);
      answer.contents.forEach((contents, key) => schemas.set(key, ready(contents)));
      if (!covers.first) {
        // the frame is the same on a later call: only the contents of the schemas asked for
        // are new, and the ones that the answer left out are not loading any more
        covers.schemas.forEach((name) => {
          const key = schemaKey(name);
          schemas.get(key) === LOADING && schemas.delete(key);
        });
        change(entry, { schemas });
        return;
      }
      const stale = entry.dirty;
      entry.dirty = false;
      // what was asked for while the refresh ran is still being read, from the database as it is
      // now: it stays, or its row would ask for it a second time
      const underWay = map => new Map(
        Array.from(map).filter(([, load]) => load.status === 'loading'));
      change(entry, {
        outline: ready(answer.outline),
        schemas,
        details: underWay(entry.view.details),
        sources: underWay(entry.view.sources),
        stale,
        refreshing: false,
      });
    },
    lose(entry, { covers }, failure) {
      if (covers.first) {
        // a refresh that is stopped leaves what was shown; one that fails says so
        const kept = failure.code === CANCELLED && entry.view.refreshing
          && entry.view.outline.status === 'ready';
        change(entry, kept ? { refreshing: false }
          : { outline: failed(failure), refreshing: false });
        return;
      }
      const schemas = new Map(entry.view.schemas);
      covers.schemas.forEach(name => schemas.set(schemaKey(name), failed(failure)));
      change(entry, { schemas });
    },
  },

  details: {
    take(entry) {
      const items = Array.from(entry.queue.details.values()).slice(0, MAX_DETAILS);
      if (items.length === 0) {
        return null;
      }
      items.forEach(item => entry.queue.details.delete(item.id));
      return { shell: items[0].shell, covers: { refs: items.map(i => i.ref) } };
    },
    waiting(entry) {
      const refs = Array.from(entry.queue.details.values()).map(i => i.ref);
      entry.queue.details = new Map();
      return refs.length > 0 ? [{ covers: { refs } }] : [];
    },
    start: (entry, { shell, covers }) => calls().detailsCall(shell, entry.view.target, covers.refs),
    settle(entry, { covers }, answer) {
      const details = new Map(entry.view.details);
      covers.refs.forEach((ref, i) => details.set(
        objectId(ref), answer[i] || failed({ code: 'NO_ANSWER', message: '' })));
      change(entry, { details });
    },
    lose(entry, { covers }, failure) {
      const details = new Map(entry.view.details);
      covers.refs.forEach(ref => details.set(objectId(ref), failed(failure)));
      change(entry, { details });
    },
  },

  source: {
    take(entry) {
      const next = entry.queue.source.values().next();
      if (next.done) {
        return null;
      }
      entry.queue.source.delete(next.value.id);
      return { shell: next.value.shell, covers: { ref: next.value.ref } };
    },
    waiting(entry) {
      const found = Array.from(entry.queue.source.values())
        .map(i => ({ covers: { ref: i.ref } }));
      entry.queue.source = new Map();
      return found;
    },
    start: (entry, { shell, covers }) => calls().sourceCall(shell, entry.view.target, covers.ref),
    settle(entry, { covers }, answer) {
      const sources = new Map(entry.view.sources);
      sources.set(objectId(covers.ref), ready(answer));
      // a definition can be a megabyte: only the newest KEEP_SOURCES are kept
      Array.from(sources.entries()).filter(([, load]) => load.status === 'ready')
        .slice(0, -KEEP_SOURCES).forEach(([key]) => sources.delete(key));
      change(entry, { sources });
    },
    lose(entry, { covers }, failure) {
      change(entry, { sources: put(entry.view.sources, objectId(covers.ref), failed(failure)) });
    },
  },
});
