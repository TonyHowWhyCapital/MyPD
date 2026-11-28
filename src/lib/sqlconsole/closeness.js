// How close what was typed is to one name. Pure: two strings in, one number out.
//
// Both sides are folded first (lower case; `_`, blanks, `.` and `-` taken out), so `ORDER_I`,
// `orderi` and `Order I` are the same thing typed. A score of 0 is "not close". Otherwise the
// thousands digit is the tier and the rest says how good the match is inside the tier:
//
//   4xxx starts    the name starts with what was typed        cost = letters still to type
//   3xxx contains  what was typed is inside the name          cost = where it begins
//   2xxx inOrder   the typed letters appear in this order     cost = letters skipped (see below)
//   1xxx slip      one typing slip away from the name's head  cost = difference in length
//
//   score = tier * 1000 + 999 - min(cost, 999)
//
// A higher tier always wins: no cost can carry a name into the tier above.
//
// Examples, typed against the folded name:
//
//   typed     name            score   why
//   ord       orders          4996    starts, 3 letters left
//   orders    orders          4999    starts, nothing left: the exact name is the best there is
//   ord       orderitems      4992    starts, 7 left
//   ord       vordersummary   3998    contains at 1
//   ord       workorders      3995    contains at 4
//   itm       orderitems      2993    in order: i5 t6 m8, one skipped inside + 5 before
//   orderi    orderdetails    2995    in order, 4 skipped
//   oredrs    orders          1999    slip: two letters swapped
//   ordwrs    orders          1999    slip: a wrong letter
//   ordrs     orders          2998    in order (a missing letter is also "in order")
//   orderss   orders          1998    slip: an extra letter
//   ord       oracle          0       a wrong letter, but only 2 letters agree
//   xyz       orders          0

export const TIER = {
  starts: 4, contains: 3, inOrder: 2, slip: 1,
};

// A slip match needs this many typed letters that agree with the name, so two letters and a
// wrong one do not list every name that starts with those two.
const SLIP_AGREE = 3;
const COST_MAX = 999;

const IGNORED = /[_\s.-]/g;

/** What matching compares: lower case, without `_`, blanks, `.` and `-`. */
export const fold = text => `${text === undefined || text === null ? '' : text}`
  .toLowerCase().replace(IGNORED, '');

/** The tier of a score, 0 to 4. */
export const tierOf = score => Math.floor(score / 1000);

const scoreOf = (tier, cost) => tier * 1000 + COST_MAX - Math.min(cost, COST_MAX);

// The cost of typed letters that appear in the name in this order, each at the first place
// after the one before: the letters left out before the last one, or -1 when they do not.
const skippedInOrder = (typed, name) => {
  let at = -1;
  let first = -1;
  for (let i = 0; i < typed.length; i += 1) {
    at = name.indexOf(typed[i], at + 1);
    if (at < 0) {
      return -1;
    }
    first = i === 0 ? at : first;
  }
  return first + (at - first + 1 - typed.length);
};

// One slip against the head of the name, with no table of distances: walk the common head,
// then one of four things happened at the first letter that differs.
//   p = length of the common head of typed and name
//   wrong letter:   name starts with typed.slice(p + 1) at p + 1     agree = typed.length - 1
//   extra letter:   name starts with typed.slice(p + 1) at p         agree = typed.length - 1
//   missing letter: name starts with typed.slice(p) at p + 1         agree = typed.length
//   swapped:        typed[p] = name[p + 1], typed[p + 1] = name[p], and name starts with
//                   typed.slice(p + 2) at p + 2                      agree = typed.length
// A slip counts when agree >= SLIP_AGREE. O(typed.length) for a name, where the edit distance
// of testdata/query_tokens.js is O(n * m) and compares whole names, which finds nothing while a
// name is half typed.
const isSlip = (typed, name) => {
  const m = typed.length;
  if (m < SLIP_AGREE) {
    return false;
  }
  let p = 0;
  while (p < m && p < name.length && typed[p] === name[p]) {
    p += 1;
  }
  if (p === m) {
    return false;
  }
  const rest = typed.slice(p + 1);
  return (m - 1 >= SLIP_AGREE && (name.startsWith(rest, p + 1) || name.startsWith(rest, p)))
    || name.startsWith(typed.slice(p), p + 1)
    || (typed[p] === name[p + 1] && typed[p + 1] === name[p]
      && name.startsWith(typed.slice(p + 2), p + 2));
};

/**
 * @param {string} typed  folded; '' is close to everything (tier starts)
 * @param {string} name   folded; '' is close to nothing
 * @returns {number}  0, or tier * 1000 + 999 - cost
 */
export const closeness = (typed, name) => {
  if (!name) {
    return 0;
  }
  if (name.startsWith(typed)) {
    return scoreOf(TIER.starts, name.length - typed.length);
  }
  const at = name.indexOf(typed);
  if (at > 0) {
    return scoreOf(TIER.contains, at);
  }
  if (typed.length >= 2) {
    const skipped = skippedInOrder(typed, name);
    if (skipped >= 0) {
      return scoreOf(TIER.inOrder, skipped);
    }
  }
  return isSlip(typed, name) ? scoreOf(TIER.slip, Math.abs(name.length - typed.length)) : 0;
};
