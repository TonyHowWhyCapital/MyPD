import React, {useEffect, useRef, useState} from 'react';

import { SimpleTab, FormatMessage } from 'components';
import { getEntityOrViewByName } from '../../../lib/datasource_util';
import EntityBase from './EntityBase';
import EntityCode from './EntityCode';
import EntityIndexes from './EntityIndexes';
import EntityKeys from './EntityKeys';

import './style/index.less';
import {removeDataByTabId} from '../../../lib/cache';
import { useUnsaved } from '../../../lib/unsaved';
import {getPrefix} from '../../../lib/prefixUtil';
import {subscribeEvent, unSubscribeEvent} from '../../../lib/subscribe';
import CheckDetail from '../checkrule/CheckDetail';

const Entity = React.memo(({prefix, dataSource, entity, tabDataChange, tabKey,
                             group, BaseExtraCom, customerHeaders, type, getConfig, saveUserData,
                             FieldsExtraOpt, updateDataSource, param, hasRender, hasDestory,
                             getDataSource, openDict, openConfig, setMenuType,
                             openCheckRuleConfig, jumpDetail}) => {
  const eventId = Math.uuid();
  const [key, setKey] = useState(Math.uuid());
  const [iniData, setInitData] = useState(getEntityOrViewByName(dataSource, entity) || {});
  const [data, updateData] = useState(iniData);
  const tabRef = useRef(null);
  const dataRef = useRef(data);
  dataRef.current = data;
  useEffect(() => {
    // tab的数据发生变化是需要更新
    const name = 'tabDataChange';
    subscribeEvent(name, ({id, d}) => {
      if (id === entity) {
        setInitData(d);
        updateData(d);
        setKey(Math.uuid());
      }
    }, eventId);
    return () => {
      unSubscribeEvent(name, eventId);
    };
  }, []);
  useEffect(() => () => {
    removeDataByTabId(tabKey);
  }, []);
  // In the diagram's drawer this editor writes to the tab cache, which the project already
  // covers, so the drawer needs no line of its own. Outside a drawer the claim is ignored.
  useUnsaved(() => null, undefined, { wholeDialog: true });
  useEffect(() => {
    tabDataChange && tabDataChange({
      type: 'entity',
      key: entity,
      data,
      isInit: true,
    });
  }, []);
  const _jumpDetail = (...args) => {
    tabRef.current.updateActive('base');
    jumpDetail(...args);
  };
  const dataChange = (value, name, optType) => {
    updateData((pre) => {
      const tempData = {
        ...pre,
        [name]: value,
      };
      if (optType === 'delete') {
        // 如果是删除字段 需要把对应的索引同时删除
        tempData.indexes = (tempData.indexes || []).map((i) => {
          return {
            ...i,
            fields: (i.fields || [])
              .filter(f => (tempData.fields || [])
                .findIndex(field => field.id === f.fieldDefKey) > -1),
          };
        });
        // a key cannot hold on to a column that is gone
        if (tempData.keys) {
          tempData.keys = tempData.keys.map(k => ({
            ...k,
            fields: (k.fields || []).filter(id => (tempData.fields || []).some(f => f.id === id)),
          }));
        }
      }
      tabDataChange && tabDataChange({
        type: 'entity',
        key: entity,
        data: {
          ...tempData,
          notes: (getEntityOrViewByName(dataSource, entity) || {}).notes || {},
        },
        isInit: false,
      });
      return tempData;
    });
  };
  const getRestData = () => {
    return dataRef.current;
  };
  const setType = () => {
    setMenuType('5');
    openCheckRuleConfig(true);
  };
  const currentPrefix = getPrefix(prefix);
  return <div className={`${currentPrefix}-entity`}>
    {/*<div className={`${currentPrefix}-entity-title`}>{entity}</div>*/}
    <div className={`${currentPrefix}-entity-content`} key={key}>
      <SimpleTab
        ref={tabRef}
        options={[
          {
            key: 'base',
            title:  FormatMessage.string({id: 'tableEdit.data'}),
            content: <EntityBase
              openConfig={openConfig}
              getRestData={getRestData}
              type={type}
              getDataSource={getDataSource}
              hasRender={hasRender}
              hasDestory={hasDestory}
              param={param}
              customerHeaders={customerHeaders}
              FieldsExtraOpt={FieldsExtraOpt}
              data={iniData}
              dataSource={dataSource}
              BaseExtraCom={BaseExtraCom}
              dataChange={dataChange}
              updateDataSource={updateDataSource}
              openDict={openDict}
            />,
          },
          {
            key: 'indexes',
            title: FormatMessage.string({id: 'tableEdit.indexes'}),
            content: <EntityIndexes
              data={data} // 数据发生变化时需要更新
              prefix={prefix}
              dataChange={dataChange}
            />,
          },
          {
            key: 'keys',
            title: FormatMessage.string({id: 'tableEdit.keys'}),
            content: <EntityKeys data={data} prefix={prefix} dataChange={dataChange}/>,
          },
          {
            key: 'dbDDL',
            title: FormatMessage.string({id: 'tableEdit.dbDDL'}),
            content: <EntityCode
              codeType='dbDDL'
              type={type}
              group={group}
              data={data} // 数据发生变化时需要更新
              dataSource={dataSource}
              updateDataSource={updateDataSource}
            />,
          },
          {
            key: 'appCode',
            title: FormatMessage.string({id: 'tableEdit.appCode'}),
            content: <EntityCode
              codeType='appCode'
              type={type}
              group={group}
              data={data} // 数据发生变化时需要更新
              dataSource={dataSource}
              getConfig={getConfig}
              saveUserData={saveUserData}
              dataChange={dataChange}
              getDataSource={getDataSource}
              updateDataSource={updateDataSource}
            />,
          },
          ].concat(type === 'entity' ? [{
          key: 'check',
          title: FormatMessage.string({id: 'project.checkRule'}),
          content: <CheckDetail
            jumpDetail={_jumpDetail}
            setType={setType}
            isTab
            tabData={data}
            dataSource={dataSource}
          />,
        }] : [])}
      />
    </div>
  </div>;
});

export default Entity;
