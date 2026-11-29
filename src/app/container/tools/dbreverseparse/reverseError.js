import React from 'react';
import {Modal, Terminal, FormatMessage} from 'components';
import {getLogPath, showItemInFolder} from '../../../../lib/middle';

// What the engine said when a read of the database failed, in the terminal of the log, with the
// way to the log file
export const showReverseError = (body) => {
  const termReady = (term) => {
    term.write(body || '');
  };
  Modal.error({
    bodyStyle: {width: '80%'},
    contentStyle: {width: '100%', height: '100%'},
    title: FormatMessage.string({id: 'dbReverseParse.parseDbError'}),
    message: <div>
      <div style={{textAlign: 'center'}}>
        <FormatMessage id='dbConnect.log'/><a onClick={showItemInFolder}>{getLogPath()}</a></div>
      <Terminal termReady={termReady}/>
    </div>,
  });
};
