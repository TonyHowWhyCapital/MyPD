// Where a section starts on paper: on a new page or not, upright or on its side, and for
// the table details whether every table gets a page of its own. The section keeps only
// what differs from following the document.
export const ORIENTATIONS = ['portrait', 'landscape'];
const FLAGS = ['break', 'tableBreak'];

export const pageOf = (section) => {
  const stored = (section && section.page) || {};
  return {
    break: stored.break === true,
    tableBreak: stored.tableBreak === true,
    orientation: ORIENTATIONS.includes(stored.orientation) ? stored.orientation : '',
  };
};

export const setPage = (section, change) => {
  const next = { ...pageOf(section), ...change };
  const page = {
    ...FLAGS.reduce((out, f) => (next[f] ? { ...out, [f]: true } : out), {}),
    ...(ORIENTATIONS.includes(next.orientation) ? { orientation: next.orientation } : {}),
  };
  const { page: dropped, ...rest } = section;
  return Object.keys(page).length ? { ...rest, page } : rest;
};

// Whether the section lies on its side, given how the document does.
export const landscapeOf = (section, documentLandscape) => {
  const { orientation } = pageOf(section);
  return orientation ? orientation === 'landscape' : !!documentLandscape;
};

// The blocks of the sections of one model, each led by a `page` block where a new page
// starts. `landscape` is only set where the paper turns, and turning it starts a page too.
export const pagedSections = (sections, build, landscape, from = landscape) => {
  let current = !!from;
  const blocks = sections.flatMap((s) => {
    const next = landscapeOf(s, landscape);
    const turned = next !== current;
    current = next;
    const body = build(s);
    if (!body.length || !(turned || pageOf(s).break)) return body;
    return [{ type: 'page', ...(turned ? { landscape: next } : {}) }, ...body];
  });
  return { blocks, landscape: current };
};

// How the paper lies where the first block of `type` stands.
export const landscapeAt = (doc, type) => {
  const blocks = doc.blocks.slice(0, Math.max(doc.blocks.findIndex(b => b.type === type), 0));
  const turns = blocks.filter(b => b.type === 'page' && typeof b.landscape === 'boolean');
  return turns.length ? turns[turns.length - 1].landscape : !!(doc.layout && doc.layout.landscape);
};

// Every way the paper lies in the report, the way of the document first.
export const landscapesOf = (doc) => {
  const base = !!(doc.layout && doc.layout.landscape);
  const turned = doc.blocks.some(b => b.type === 'page' && typeof b.landscape === 'boolean' && b.landscape !== base);
  return turned ? [base, !base] : [base];
};
