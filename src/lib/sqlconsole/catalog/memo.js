// What the user opened in the tree of one tab, kept across the remount a project refresh causes:
// the open nodes, the search text and where the list was scrolled to. One entry for each draft
// and target (the same tab on another database has its own), the 24 most recently used. Module
// state, never written to disk: it holds names read from a database.

export const MAX_VIEWS = 24;

/**
 * @typedef {Object} ViewState
 * @property {ReadonlySet<string>|null} expanded   null: nothing opened yet, the initial set
 * @property {string} query
 * @property {number} scroll
 */

/** @type {ViewState} */
const FRESH = Object.freeze({ expanded: null, query: '', scroll: 0 });

/** @type {Map<string, ViewState>} in order of use, the oldest first */
const views = new Map();

const keyOf = (draftId, targetKey) => `${draftId}\u0000${targetKey}`;

/**
 * @param {string} draftId
 * @param {string} targetKey
 * @returns {ViewState}
 */
export const recall = (draftId, targetKey) => views.get(keyOf(draftId, targetKey)) || FRESH;

/**
 * @param {string} draftId
 * @param {string} targetKey
 * @param {ViewState} state
 */
export const remember = (draftId, targetKey, state) => {
  const key = keyOf(draftId, targetKey);
  views.delete(key);
  views.set(key, state);
  Array.from(views.keys()).slice(0, -MAX_VIEWS).forEach(old => views.delete(old));
};

/** Tests only. */
export const forgetViews = () => views.clear();
