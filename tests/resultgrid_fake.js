// What a test of the result grid shares: the grid with the state its parent keeps for it. Not a
// test: jest reads only *.test.js.
import React from 'react';
import { act, Simulate } from 'react-dom/test-utils';
import ResultGrid from '../src/components/resultgrid';
import { plainView, rowOrder } from '../src/lib/sqlconsole/grid_view';

/**
 * The grid held as ResultView holds it: the view in state, the row order derived from it.
 * `seen` is called with every view, for a test that asks what the grid asked for.
 */
export const Host = ({
  columns, rows, seen, ...rest
}) => {
  const [view, setView] = React.useState(() => plainView(columns.length));
  const order = React.useMemo(
    () => rowOrder(view.sorts, columns, rows), [view.sorts, columns, rows],
  );
  const onView = (next) => {
    if (seen) {
      seen(next);
    }
    setView(next);
  };
  return <ResultGrid
    columns={columns}
    rows={rows}
    view={view}
    order={order}
    onView={onView}
    {...rest}
  />;
};

/**
 * What a user's click on a cell, a row number or the corner is to the grid: the left button going
 * down. `modes` are the keys held (ctrlKey, metaKey, shiftKey).
 */
export const mouseDownOn = (el, modes = {}) => act(() => {
  Simulate.mouseDown(el, { button: 0, ...modes });
});

export default Host;
