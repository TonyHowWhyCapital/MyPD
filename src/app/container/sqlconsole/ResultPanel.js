// The lower block: a strip "Summary | Result 1 | Result 2 ..." and what the chosen one shows.
//
// Nothing about a run is kept here but the tab the user picked: the run is the reducer state of
// the query tab. A run that has ended opens on initialResultTab(); a new run opens on the summary.
import React, { useState } from 'react';
import { FormatMessage } from 'components';
import { getPrefix } from '../../../lib/prefixUtil';
import { initialResultTab, resultSets } from '../../../lib/sqlconsole/model';
import { shownRun } from '../../../lib/sqlconsole/lifecycle';
import ResultView from './ResultView';
import Summary from './Summary';
import { RUN_KEYS } from './runKey';

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.panel.${id}`, data });

const Tab = ({
  base, on, onClick, children,
}) => <span className={`${base}-tab${on ? ` ${base}-tab-on` : ''}`} onClick={onClick}>
  {children}
</span>;

/**
 * @param {{state: Object, canSelect: boolean, onSelect: (span: Object) => void}} props
 *   state: the run state of lifecycle.js; canSelect: the editor still holds the text of the run
 */
const ResultPanel = ({ state, canSelect, onSelect }) => {
  const base = `${getPrefix()}-sqlconsole-panel`;
  const [pick, setPick] = useState({ run: '', tab: 'summary' });
  const shown = shownRun(state);
  if (!shown) {
    return <div className={base}>
      <div className={`${base}-empty`}>{tr('idle', { key: RUN_KEYS[0], alt: RUN_KEYS[1] })}</div>
    </div>;
  }
  const run = { ...shown, ms: state.last ? state.last.ms : 0 };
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
        ? <ResultView key={`${run.startedAt}:${current.item.no}`} item={current.item}/>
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
