import React, {useEffect, forwardRef, useImperativeHandle, useRef} from 'react';

import {Icon, FormatMessage} from 'components';
import {connectDB} from '../../../../lib/middle';
import {showReverseError} from './reverseError';
import {getPrefix} from '../../../../lib/prefixUtil';
import {connProperties} from '../../../../lib/db_database';

export default React.memo(forwardRef(({prefix, dataSource, getDbData, config,
                                        parseFinish, parseError}, ref) => {
  const parserRef = useRef(null);
  const dbConn = dataSource?.dbConn || [];
  const parser = () => {
    const dbData = getDbData();
    const conn = dbConn.filter(d => d.defKey === dbData.defKey)[0];
    const properties = connProperties(conn, dbData.database);
    parserRef.current = connectDB(dataSource, config, properties, 'DBReverseGetAllTablesList', (data) => {
      if (data.status === 'FAILED') {
        showReverseError(data.body);
        parseError();
      } else {
        let tempData = data.body;
        if (dbData.flag === 'UPPERCASE') {
          tempData = tempData.map(d => ({
            ...d,
            defKey: d.defKey.toLocaleUpperCase(),
            originDefKey: d.defKey,
          }));
        } else if (dbData.flag === 'LOWCASE') {
          tempData = tempData.map(d => ({
            ...d,
            defKey: d.defKey.toLocaleLowerCase(),
            originDefKey: d.defKey,
          }));
        } else {
          tempData = tempData.map(d => ({
            ...d,
            originDefKey: d.defKey,
          }));
        }
        parseFinish(tempData);
      }
    });
  };
  useImperativeHandle(ref, () => {
    return {
      parser,
    };
  }, []);
  useEffect(() => {
    parser();
    return () => {
      parserRef.current?.kill(0);
    };
  }, []);
  const currentPrefix = getPrefix(prefix);
  return <div className={`${currentPrefix}-dbreverseparse-db-parse`}>
    <Icon type='fa-spinner'/><span>
      <FormatMessage id='dbReverseParse.parseDb'/>
    </span>
  </div>;
}));
