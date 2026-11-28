// The best width of a column of the result grid: its name with the sort mark, and the widest of
// all its rows, measured with a canvas in the grid's own font. Where there is no canvas the
// estimate that sets the first widths stands in.
import { fitWidth, MAX_FIT_WIDTH } from '../../lib/grid_util';
import { CHAR_WIDTH, MIN_WIDTH, PADDING, widthOf } from '../../lib/sqlconsole/cells';
import { fitTexts } from '../../lib/sqlconsole/grid_view';

// what a cell takes beside its text: its padding of 8 and 8, the line at its end, and a little
// over so that a text measured to the pixel above does not end in an ellipsis
const ROOM = 20;
// the sort mark after a name, widest case: its glyph, the priority number and the space before it
const MARK = ' ▼9';

let canvas;
const contextOf = () => {
  try {
    canvas = canvas || document.createElement('canvas');
    return canvas.getContext('2d') || null;
  } catch (e) {
    return null;
  }
};

const measurer = (context, font) => {
  if (!context) {
    return text => widthOf(text, MAX_FIT_WIDTH / CHAR_WIDTH) * CHAR_WIDTH;
  }
  return (text) => {
    // the canvas keeps one font at a time, and the header's is not the cells'
    // eslint-disable-next-line no-param-reassign
    context.font = font;
    return Math.ceil(context.measureText(text).width);
  };
};

/**
 * @param {Element} el  the grid, whose font the cells and the header have
 * @returns {(column: Object, cells: Array) => number}  the best width of a column, from its name
 *   and its cell in every row, in px between the grid's minimum and MAX_FIT_WIDTH
 */
export const bestWidthIn = (el) => {
  const style = el ? window.getComputedStyle(el) : {};
  const font = weight => `${weight} ${style.fontSize || '12px'} ${style.fontFamily || 'sans-serif'}`;
  const context = contextOf();
  const head = measurer(context, font(600));
  const body = measurer(context, font(400));
  const room = context ? ROOM : PADDING;
  return (column, cells) => {
    const [name, ...texts] = fitTexts(column, cells);
    return Math.max(MIN_WIDTH, fitWidth([`${name}${MARK}`], head, room), fitWidth(texts, body, room));
  };
};
