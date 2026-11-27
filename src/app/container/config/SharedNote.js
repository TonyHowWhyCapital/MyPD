import React from 'react';
import { FormatMessage } from 'components';
import {getPrefix} from '../../../lib/prefixUtil';

export default React.memo(({prefix}) => <div className={`${getPrefix(prefix)}-setting-shared-note`}>
  <FormatMessage id='sharedSettings.note'/>
</div>);
