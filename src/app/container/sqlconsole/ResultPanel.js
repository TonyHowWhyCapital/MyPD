// The lower block: a strip "Summary | Result 1 | Result 2 ..." and what the chosen one shows.
//
// Nothing about a run is kept here but the tab the user picked and how each result was left: the
// run is the reducer state of the query tab. A run that has ended opens on initialResultTab(); a
// new run opens on the summary.
//
// Only the chosen tab is mounted, so what the user did to a result (its sort, the order and the
// widths of its columns, the selection and where it was scrolled to) is held here while another
// tab is shown, and handed back when the result is shown again. It is held in a ref: a scroll
// writes it and draws nothing. A new run starts with nothing held.
import React, { useCallback, useRef, useState } from 'react';
import { FormatMessage } from 'components';
import { getPrefix } from '../../../lib/prefixUtil';
import { initialResultTab, resultSets } from '../../../lib/sqlconsole/model';
import { shownRun } from '../../../lib/sqlconsole/lifecycle';
import ResultView from './ResultView';
import Summary from './Summary';
import { RUN_KEYS } from './runKey';

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.panel.${id}`, data });

// where a result set stands among those of its unit. A unit that was cut short (`elided`) is not
// whole, so its count is unknown.
const placeOf = (units, set, sets) => {
  const unit = units.find(u => u.index === set.unit);
  const own = sets.filter(s => s.unit === set.unit);
  return {
    unit: set.unit,
    at: own.indexOf(set),
    count: unit && unit.items.some(i => i.kind === 'elided') ? null : own.length,
  };
};

const Tab = ({
  base, on, onClick, children,
}) => <span className={`${base}-tab${on ? ` ${base}-tab-on` : ''}`} onClick={onClick}>
  {children}
</span>;

/**
 * @param {{state: Object, canSelect: boolean, onSelect: (span: Object) => void,
 *   catalogRef: {current: Object}}} props
 *   state: the run state of lifecycle.js; canSelect: the editor still holds the text of the run;
 *   catalogRef: the tab's catalog target and shell, for the SQL of a row
 */
const ResultPanel = ({
  state, canSelect, onSelect, catalogRef,
}) => {
  const base = `${getPrefix()}-sqlconsole-panel`;
  const [pick, setPick] = useState({ run: '', tab: 'summary' });
  const kept = useRef({ run: null, sets: {} });
  const keep = useCallback((no, patch) => {
    kept.current.sets[no] = { ...kept.current.sets[no], ...patch };
  }, []);
  const shown = shownRun(state);
  if (!shown) {
    return <div className={base}>
      <div className={`${base}-empty`}>{tr('idle', { key: RUN_KEYS[0], alt: RUN_KEYS[1] })}</div>
    </div>;
  }
  const run = { ...shown, ms: state.last ? state.last.ms : 0 };
  if (kept.current.run !== run.startedAt) {
    kept.current = { run: run.startedAt, sets: {} };
  }
  const finished = !!run.stop;
  const sets = resultSets(run.units);
  // the picked tab holds for one run, and again for the end of it
  const id = `${run.startedAt}:${finished}`;
  const wanted = pick.run === id ? pick.tab : null;
  const initial = finished ? initialResultTab(run) : 'summary';
  const tab = wanted !== null && (wanted === 'summary' || sets.some(s => s.item.no === wanted))
    ? wanted : initial;
  const current = sets.find(s => s.item.no === tab);
  return <div className={base}>
    <div className={`${base}-tabs`}>
      <Tab base={base} on={tab === 'summary'} onClick={() => setPick({ run: id, tab: 'summary' })}>
        {tr('summary')}
      </Tab>
      {sets.map(({ item }) => <Tab
        key={item.no}
        base={base}
        on={tab === item.no}
        onClick={() => setPick({ run: id, tab: item.no })}
      >
        {tr('result', { no: item.no })}
      </Tab>)}
    </div>
    <div className={`${base}-body`}>
      {current
        ? <ResultView
          key={`${run.startedAt}:${current.item.no}`}
          item={current.item}
          plan={run.plan}
          {...placeOf(run.units, current, sets)}
          catalogRef={catalogRef}
          kept={kept.current.sets[current.item.no]}
          onKeep={keep}
        />
        : <Summary
          run={run}
          canSelect={canSelect}
          onSelect={onSelect}
          onResult={no => setPick({ run: id, tab: no })}
        />}
    </div>
  </div>;
};

export default React.memo(ResultPanel);
