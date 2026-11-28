import { closeness, fold, tierOf } from '../src/lib/sqlconsole/closeness';

describe('fold', () => {
  test('ignores case, `_`, blanks, `.` and `-`', () => {
    expect(fold('ORDER_I')).toBe('orderi');
    expect(fold('Order Item')).toBe('orderitem');
    expect(fold('dbo.Order-Log')).toBe('dboorderlog');
    expect(fold('訂 單')).toBe('訂單');
  });

  test('leaves other characters alone, and nothing becomes text of its own', () => {
    expect(fold('a1$#')).toBe('a1$#');
    expect(fold(undefined)).toBe('');
    expect(fold(null)).toBe('');
  });
});

describe('closeness: one integer per comparison', () => {
  // typed, name (both as fold gives them), the score
  test.each([
    ['ord', 'orders', 4996],
    ['orders', 'orders', 4999],
    ['ord', 'orderitems', 4992],
    ['ord', 'vordersummary', 3998],
    ['ord', 'workorders', 3995],
    ['itm', 'orderitems', 2993],
    ['orderi', 'orderdetails', 2995],
    ['oredrs', 'orders', 1999],
    ['ordwrs', 'orders', 1999],
    ['ordrs', 'orders', 2998],
    ['orderss', 'orders', 1998],
    ['ord', 'oracle', 0],
    ['xyz', 'orders', 0],
  ])('%s against %s is %i', (typed, name, score) => {
    expect(closeness(typed, name)).toBe(score);
  });

  test('an empty name is close to nothing, an empty query to everything', () => {
    expect(closeness('ord', '')).toBe(0);
    expect(closeness('', 'orders')).toBe(4993);
    expect(closeness('', '')).toBe(0);
  });

  test('a score names its tier in the thousands', () => {
    expect([4996, 3995, 2993, 1999, 0].map(tierOf)).toEqual([4, 3, 2, 1, 0]);
  });

  test('a better tier is never overtaken by the cost of a worse one', () => {
    const longName = `${'x'.repeat(2000)}order`;
    expect(tierOf(closeness('order', 'order'))).toBe(4);
    expect(tierOf(closeness('order', `a${'b'.repeat(2000)}`))).toBe(0);
    // the longest possible name that still starts with what was typed beats the best contains
    expect(closeness('o', `o${'x'.repeat(3000)}`)).toBeGreaterThan(closeness('o', 'xo'));
    expect(closeness('order', longName)).toBe(3000 + 999 - 999);
  });

  describe('one typing slip from the start of the name', () => {
    test.each([
      ['orderz', 'orders', true, 'a wrong letter'],
      ['ordxers', 'orders', true, 'an extra letter'],
      ['orderss', 'orders', true, 'an extra letter at the end'],
      ['oredrs', 'orders', true, 'two letters swapped'],
      ['odrers', 'orders', true, 'two letters swapped, earlier'],
      ['xrders', 'orders', true, 'a wrong first letter'],
      ['oxxers', 'orders', false, 'two slips'],
      ['ordxxrs', 'orders', false, 'two extra letters'],
      ['or', 'orders', false, 'a prefix is no slip'],
    ])('%s against %s: %s', (typed, name, isSlip) => {
      expect(tierOf(closeness(typed, name)) === 1).toBe(isSlip);
    });

    test('needs three typed letters that agree with the name', () => {
      // `ord` against `oracle`: the wrong letter leaves two that agree
      expect(closeness('ord', 'oracle')).toBe(0);
      expect(closeness('orx', 'orders')).toBe(0);
      // a swap at the start of a three letter word agrees on all three
      expect(closeness('roc', 'orc')).toBe(1999);
      // a wrong letter needs four typed letters
      expect(closeness('orax', 'orders')).toBe(0);
      expect(tierOf(closeness('ordx', 'orders'))).toBe(1);
    });

    test('costs the difference in length', () => {
      expect(closeness('orderz', 'orders')).toBe(1999);
      expect(closeness('orderz', 'orderitems')).toBe(1995);
      expect(closeness('orderss', 'orders')).toBe(1998);
    });
  });
});
