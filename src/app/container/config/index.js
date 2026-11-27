import React from 'react';
import { SimpleTab, FormatMessage } from 'components';

import './style/index.less';
import EntityInit from './EntityInitFields';
import SystemParameter from './SystemParameter';
import FieldConfig from './FieldConfig';
import DictSQLTemplate from './DictSQLTemplate';
//import DbConnect from './DbConnect';
import {getPrefix} from '../../../lib/prefixUtil';
import SharedNote from './SharedNote';

const Components = {
    EntityInit,
  SystemParameter,
    FieldConfig,
  DictSQLTemplate,
  //DbConnect,
};
export default React.memo(({prefix, dataSource, dataChange, updateDataSource,
                             config, getDataSource, active = ''}) => {
  const configTab = ['EntityInit', 'FieldConfig', 'SystemParameter', 'DictSQLTemplate']
  const currentPrefix = getPrefix(prefix);
  return <SimpleTab
      defaultActive={active.split('.')[0] || 'EntityInit'}
    options={configTab
      .map((d) => {
        const Com = Components[d] || '';
        return {
          key: d,
          title: FormatMessage.string({id: `config.${d}`}) || d,
          content: <>
            {d !== 'SystemParameter' && <SharedNote prefix={currentPrefix}/>}
            <Com active={active} config={config} getDataSource={getDataSource} updateDataSource={updateDataSource} dataSource={dataSource} prefix={currentPrefix} dataChange={dataChange}/>
          </>,
        };
      })}
  />;
});
