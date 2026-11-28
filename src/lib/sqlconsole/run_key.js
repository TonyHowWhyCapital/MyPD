/**
 * The keys that run the query, the main one first. `mod` is Cmd on a Mac and Ctrl elsewhere.
 * A chord matches only with exactly its modifiers.
 * @typedef {{key: string, mod: boolean, label: {mac: string, other: string}}} RunChord
 */
export const RUN_CHORDS = Object.freeze([
  { key: 'Enter', mod: true, label: { mac: '⌘↵', other: 'Ctrl+Enter' } },
  { key: 'F5', mod: false, label: { mac: 'F5', other: 'F5' } },
]);

/** @returns {boolean} */
export const isMac = platform => /Mac/i.test(platform || '');

/**
 * @param {{key: string, metaKey: boolean, ctrlKey: boolean, altKey: boolean, shiftKey: boolean,
 *   isComposing?: boolean}} event  a keydown
 * @param {boolean} mac
 * @returns {boolean} the event is one of the run chords
 */
export const isRunKey = (event, mac) => {
  if (event.isComposing || event.altKey || event.shiftKey) {
    return false;
  }
  const mod = mac ? event.metaKey : event.ctrlKey;
  const other = mac ? event.ctrlKey : event.metaKey;
  return !other && RUN_CHORDS.some(chord => chord.key === event.key && chord.mod === mod);
};

/** @returns {string[]} what each chord is called on this platform, in the order of RUN_CHORDS */
export const runKeyLabels = mac => RUN_CHORDS.map(
  chord => (mac ? chord.label.mac : chord.label.other),
);
