// Waiting for what a statement is written from. The store answers a request with a view that
// changes later; a person who chose "insert INSERT" waits for the columns of the table, and for
// nothing else. Pure over the store's own calls, but for the names a refresh did not find, which
// tableAfterRefresh keeps so as not to read the database again for them.

import {
  failed, objectId, ready, schemaKey,
} from './model';
import { ask, subscribe, view } from './store';

/**
 * The columns of a table or a view that the outline carried, or null: it did not (a database of
 * more than the limit, or that read failed), or the schema is not loaded.
 * @param {import('./store').CatalogView} current
 * @param {import('./model').ObjectRef} ref
 * @returns {ReadonlyArray<import('./model').Column> | null}
 */
export const outlineColumns = (current, ref) => {
  const contents = current.schemas.get(schemaKey(ref.schema));
  const columns = contents && contents.status === 'ready' && contents.value.columns;
  return (columns && columns.get(objectId(ref))) || null;
};

const GONE = failed({ code: 'GONE', message: '' });

/**
 * The details of `ref`, asked for and waited for. With `columnsOnly`, the columns the outline
 * carried are enough and nothing is asked: a SELECT and an INSERT need no more, and the first
 * use of a table then costs no JVM. What comes back is ready or failed (a cancel is a failure),
 * and failed with code GONE when the catalog is dropped meanwhile.
 * @param {string} key
 * @param {import('./model').ObjectRef} ref
 * @param {{shell: Object, columnsOnly?: boolean}} options
 * @returns {Promise<import('./model').Load<import('./model').Details>>}
 */
export const detailsOf = (key, ref, { shell, columnsOnly = false }) => new Promise((resolve) => {
  const id = objectId(ref);
  const first = view(key);
  const known = columnsOnly && first && outlineColumns(first, ref);
  if (known) {
    resolve(ready(ref.kind === 'view'
      ? { kind: 'view', columns: known } : { kind: 'table', columns: known, indexes: [], keys: [] }));
    return;
  }
  let stop = () => {};
  const check = () => {
    const now = view(key);
    const load = now && now.details.get(id);
    if (now && (!load || load.status === 'loading' || load.status === 'idle')) {
      return;
    }
    stop();
    resolve(now ? load : GONE);
  };
  stop = subscribe(key, check);
  ask(key, { type: 'details', ref }, shell);
  check();
});

const sameText = (a, b) => a.toLowerCase() === b.toLowerCase();

// a part the statement wrote without quotes, as the database stores it
const folded = (part, quoted, style) => {
  if (quoted || style.fold === 'none') {
    return part;
  }
  return style.fold === 'upper' ? part.toUpperCase() : part.toLowerCase();
};

// the one of `items` that `name` is: the same text, else the only one that differs by case
const pick = (items, name, textOf) => {
  const exact = items.filter(item => textOf(item) === name);
  const near = items.filter(item => sameText(textOf(item), name));
  return (exact.length === 1 && exact[0]) || (exact.length === 0 && near.length === 1 && near[0])
    || null;
};

// The schema and the name that `parts` reach, or null when they reach another database or a
// schema that is not in the outline. `schema` is null where the dialect has no schema level.
const placeOf = (written, quoted, outline) => {
  const parts = written.map((part, at) => folded(part, !!(quoted && quoted[at]), outline.style));
  const { currentSchema } = outline;
  const hasSchemas = currentSchema !== null;
  if (parts.length < 1 || parts.length > 3) {
    return null;
  }
  const database = (parts.length === 3 || (parts.length === 2 && !hasSchemas)) ? parts[0] : null;
  let schema = currentSchema;
  if (parts.length === 3) {
    schema = parts[1] === '' ? currentSchema : parts[1];
  } else if (parts.length === 2 && hasSchemas) {
    [schema] = parts;
  }
  if ((database !== null && !sameText(database, outline.database))
    || (schema === null) !== !hasSchemas) {
    return null;
  }
  const name = parts[parts.length - 1];
  if (schema === null) {
    return { schema, name };
  }
  const head = pick(outline.schemas, schema, one => one.name);
  return head ? { schema: head.name, name } : null;
};

const NOT_FOUND = { code: 'NOT_FOUND', message: '' };

// the table or view called `name` in the contents of a schema, or why there is none: the
// failure of a kind that could not be read, else NOT_FOUND
const lookup = (contents, name) => {
  const groups = contents.groups.filter(g => g.kind === 'table' || g.kind === 'view');
  const objects = groups.reduce((all, g) => all.concat(g.state.status === 'ready'
    ? g.state.objects : []), []);
  const found = pick(objects, name, object => object.ref.name);
  const lost = groups.find(g => g.state.status === 'failed');
  return found ? { ref: found.ref } : { failure: lost ? lost.state.failure : NOT_FOUND };
};

/**
 * The table or view a name reaches in the catalog of `key`, waited for with its columns. The
 * outline is asked for when it was never read (the sidebar is folded), then the schema's
 * contents when they are not loaded, then the details: only they say which columns the database
 * computes. A part written without quotes is folded as the database folds it, then matched as
 * stored, else as the only one that differs by case; a quoted part is matched as written first.
 * @param {string} key
 * @param {{ref: import('./model').ObjectRef} | {parts: string[], quoted?: boolean[]}} named
 * @param {{shell: Object}} options
 * @returns {Promise<{outline: import('./model').Outline, ref: import('./model').ObjectRef,
 *   columns: ReadonlyArray<import('./model').Column>}
 *   | {outline: import('./model').Outline|null, failure: {code: string, message: string}}>}
 */
export const tableOf = (key, named, { shell }) => new Promise((resolve) => {
  let stop = () => {};
  let started = false;
  const end = (answer) => {
    stop();
    resolve(answer);
  };
  const columnsOf = (outline, ref) => {
    stop();
    detailsOf(key, ref, { shell }).then((details) => {
      resolve(details.status === 'ready'
        ? { outline, ref, columns: details.value.columns }
        : { outline, failure: details.failure });
    });
  };
  const follow = (now, outline) => {
    if (named.ref) {
      columnsOf(outline, named.ref);
      return;
    }
    const place = placeOf(named.parts, named.quoted, outline);
    if (!place) {
      end({ outline, failure: NOT_FOUND });
      return;
    }
    const contents = now.schemas.get(schemaKey(place.schema));
    if (contents && contents.status === 'failed') {
      end({ outline, failure: contents.failure });
    } else if (contents && contents.status === 'ready') {
      const found = lookup(contents.value, place.name);
      if (found.failure) {
        end({ outline, failure: found.failure });
      } else {
        columnsOf(outline, found.ref);
      }
    } else if (!contents || contents.status === 'idle') {
      if (started) {
        end({ outline, failure: NOT_FOUND });
        return;
      }
      ask(key, { type: 'schema', schema: place.schema }, shell);
      // refused while the outline is being refreshed: asked again when that ends
      const after = view(key) && view(key).schemas.get(schemaKey(place.schema));
      started = !!after && after.status !== 'idle';
    }
  };
  const check = () => {
    const now = view(key);
    if (!now) {
      end({ outline: null, failure: GONE.failure });
    } else if (now.outline.status === 'idle') {
      ask(key, { type: 'outline' }, shell);
    } else if (now.outline.status === 'failed') {
      end({ outline: null, failure: now.outline.failure });
    } else if (now.outline.status === 'ready') {
      follow(now, now.outline.value);
    }
  };
  stop = subscribe(key, check);
  check();
});

/**
 * The whole catalog of `key` read again, as the tree's refresh button reads it, and waited for:
 * the view once the refresh is over and the outline ready or failed, or null when the entry went.
 * @param {string} key
 * @param {Object} shell
 * @returns {Promise<import('./store').CatalogView | null>}
 */
export const refreshed = (key, shell) => new Promise((resolve) => {
  let stop = () => {};
  const check = () => {
    const now = view(key);
    if (now && (now.refreshing || !['ready', 'failed'].includes(now.outline.status))) {
      return;
    }
    stop();
    resolve(now);
  };
  stop = subscribe(key, check);
  ask(key, { type: 'refresh' }, shell);
  check();
});

// The names not found right after a refresh, by catalog key: {outline, names}. While the catalog
// holds that same outline, asking again would read the whole database on every click for a name
// that is not there (a temporary table); a new outline, from any refresh, says nothing of them.
const missedAfterRefresh = new Map();

const nameOf = named => JSON.stringify([named.parts, named.quoted || []]);

const outlineValue = (key) => {
  const now = view(key);
  return now && now.outline.status === 'ready' ? now.outline.value : null;
};

/**
 * tableOf again, after a refresh of the catalog, for a name tableOf did not find: a table made
 * after the tree was read is not in it. A name not found right after a refresh is not refreshed
 * for again while the catalog holds the outline it was missing from; `missed` is then the answer.
 * @param {string} key
 * @param {{parts: string[], quoted?: boolean[]}} named
 * @param {{shell: Object}} options
 * @param {Object} missed  what tableOf answered: a failure NOT_FOUND
 * @returns {Promise<Object>}  as tableOf
 */
export const tableAfterRefresh = async (key, named, { shell }, missed) => {
  const name = nameOf(named);
  const known = missedAfterRefresh.get(key);
  if (known && known.outline === outlineValue(key) && known.names.has(name)) {
    return missed;
  }
  await refreshed(key, shell);
  const again = await tableOf(key, named, { shell });
  const outline = outlineValue(key);
  if (again.failure && again.failure.code === 'NOT_FOUND' && outline) {
    const held = missedAfterRefresh.get(key);
    const names = held && held.outline === outline ? held.names : new Set();
    missedAfterRefresh.set(key, { outline, names: names.add(name) });
  }
  return again;
};
