import React, {useEffect, useState} from 'react';
import {Button, Radio, FormatMessage, Modal, Message, Icon} from 'components';
import {
  openFileOrDirPath, readNormalFile, readDbxConnections, getDbxDefaultFile,
  getDBeaverDefaultFile, dirname, getConnLibraryFile, readConnLibrary, saveConnLibrary,
  fileExists, showFileInFolder,
} from '../../../lib/middle';
import {
  parseNavicat, parseDbxRows, parseJsonConnections, decodeDBeaverCredentials,
} from '../../../lib/dbconn_import';
import {
  parseConnLibrary, entryFromImported, mergeEntries, removeEntry, resolveItemType,
} from '../../../lib/conn_library';
import {getPrefix} from '../../../lib/prefixUtil';
import {SimpleGrid} from '../../../components/gridview';

const text = key => FormatMessage.string({id: `dbConnImport.${key}`});
const failure = err => Modal.error({
  title: FormatMessage.string({id: 'optFail'}),
  message: `${text('libraryError')}${err.message || err}`,
});

// DBX's export and DBeaver's data-sources.json are both .json files, so either may be picked
// with the button of the other tool; DBeaver's users and passwords are in a second file
// beside it, which may be missing. -> {source, conns}
const readJson = file => readNormalFile(file).then((data) => {
  // a MyPD connection file is a .json file too
  const library = parseConnLibrary(data.toString());
  if (library.ok) {
    return {source: 'mypd', conns: library.connections};
  }
  return readNormalFile(`${dirname(file)}/credentials-config.json`)
    .then(decodeDBeaverCredentials, () => ({}))
    .then(credentials => parseJsonConnections(data.toString(), credentials));
});

const fromParsed = conns => conns.map(entryFromImported);

// One entry per source of connections.
//   entries: the rows are MyPD connection file entries, not parsed connections
//   read: (file) => Promise of {source, conns}
//   toEntries: the rows as MyPD connection file entries (null where one cannot be made);
//     a source without it cannot be merged
//   removable: the rows can be deleted from the MyPD connection file
const sources = {
  library: {entries: true, removable: true},
  mypd: {
    entries: true,
    filters: [{name: 'MyPD', extensions: ['json']}],
    read: file => readNormalFile(file).then((data) => {
      const found = parseConnLibrary(data.toString());
      if (!found.ok) {
        throw new Error('Invalid MyPD connection file');
      }
      return {source: 'mypd', conns: found.connections};
    }),
    toEntries: conns => conns,
  },
  navicat: {
    filters: [{name: 'Navicat', extensions: ['ncx']}],
    read: file => readNormalFile(file)
      .then(data => ({source: 'navicat', conns: parseNavicat(data.toString())})),
    toEntries: fromParsed,
  },
  dbx: {
    filters: [{name: 'DBX', extensions: ['json', 'db']}],
    defaultPath: () => getDbxDefaultFile(),
    // anything but a .json file is DBX's data file
    read: file => (/\.json$/i.test(file) ? readJson(file)
      : readDbxConnections(file).then(rows => ({source: 'dbx', conns: parseDbxRows(rows)}))),
    toEntries: fromParsed,
  },
  dbeaver: {
    filters: [{name: 'DBeaver', extensions: ['json']}],
    defaultPath: () => getDBeaverDefaultFile(),
    read: readJson,
    toEntries: fromParsed,
  },
};

export default React.memo(({prefix, dataSource, lang, onChange}) => {
  const currentPrefix = getPrefix(prefix);
  const [state, setState] = useState({
    source: 'library', file: getConnLibraryFile(), conns: [], checked: [], error: '',
  });
  const update = (next) => {
    setState(next);
    onChange(next.conns.filter(c => next.checked.includes(c.id)));
  };
  const loadLibrary = () => {
    const base = {source: 'library', file: getConnLibraryFile(), checked: []};
    return readConnLibrary()
      .then(conns => update({...base, conns, error: ''}))
      .catch(err => update({...base, conns: [], error: err.message || `${err}`}));
  };
  useEffect(() => {
    loadLibrary();
  }, []);
  const pick = (source) => {
    const {filters, defaultPath, read} = sources[source];
    openFileOrDirPath(filters, ['openFile'], defaultPath ? {defaultPath: defaultPath()} : {})
      .then(file => read(file).then((found) => {
        update({source: found.source, file, conns: found.conns, checked: [], error: ''});
      }).catch((err) => {
        update({source, file, conns: [], checked: [], error: err.message || `${err}`});
      }));
  };
  // only one connection is imported at a time
  const choose = (c) => {
    resolveItemType(c, dataSource) && update({...state, checked: [c.id]});
  };
  const {entries, removable, toEntries} = sources[state.source];
  const mergeAll = () => {
    const incoming = toEntries(state.conns).filter(e => e);
    if (incoming.length === 0) {
      Modal.error({title: FormatMessage.string({id: 'optFail'}), message: text('nothingToMerge')});
      return;
    }
    readConnLibrary()
      .then((library) => {
        const merged = mergeEntries(library, incoming);
        return saveConnLibrary(merged.connections).then(() => merged);
      })
      .then(({added, skipped}) => {
        Message.success({
          title: FormatMessage.string({id: 'dbConnImport.merged', data: {added, skipped}}),
        });
        // the merged list is what the next pick is made from
        return loadLibrary();
      })
      .catch(failure);
  };
  const remove = (c) => {
    Modal.confirm({
      title: text('removeTitle'),
      message: FormatMessage.string({id: 'dbConnImport.removeConfirm', data: {name: c.name}}),
      lang,
      onOk: () => readConnLibrary()
        .then(library => saveConnLibrary(removeEntry(library, c.id)))
        .then(conns => update({...state, conns, checked: state.checked.filter(id => id !== c.id)}))
        .catch(failure),
    });
  };
  const mark = c => !resolveItemType(c, dataSource)
    && <span>{FormatMessage.string({id: 'dbConnImport.unsupported'})}</span>;
  const pickColumn = {
    key: 'check',
    fixed: true,
    title: '',
    render: c => <Radio checked={state.checked.includes(c.id)} onChange={() => choose(c)}/>,
  };
  const nameColumn = {key: 'name', title: text('name'), sort: c => c.name, render: c => c.name};
  const columns = entries ? [
    pickColumn,
    nameColumn,
    {
      key: 'type',
      title: text('type'),
      sort: c => c.dbType,
      render: c => <span>{c.dbType}{mark(c)}</span>,
    },
    {
      key: 'url',
      title: text('url'),
      sort: c => c.properties.url,
      // a jdbc url is long: it is cut so that the user and the delete action stay in view
      render: c => <span className={`${currentPrefix}-dbconnect-import-url`} title={c.properties.url}>
        {c.properties.url}
      </span>,
    },
    {
      key: 'username',
      title: text('username'),
      sort: c => c.properties.username,
      render: c => c.properties.username,
    },
    ...(removable ? [{
      key: 'remove',
      fixed: true,
      title: '',
      render: c => <span
        className={`${currentPrefix}-dbconnect-import-remove`}
        onClick={(e) => {
          e.stopPropagation();
          remove(c);
        }}
      >
        <Icon type='fa-trash' title={text('remove')}/>
      </span>,
    }] : []),
  ] : [
    pickColumn,
    nameColumn,
    {
      key: 'type',
      title: text('type'),
      sort: c => c.sourceType,
      render: c => <span>{c.sourceType}{mark(c)}</span>,
    },
    {
      key: 'host',
      title: text('host'),
      sort: c => c.host,
      render: c => `${c.host || ''}${c.port ? `:${c.port}` : ''}`,
    },
    {key: 'database', title: text('database'), sort: c => c.database, render: c => c.database},
    {key: 'username', title: text('username'), sort: c => c.username, render: c => c.username},
  ];
  return <div className={`${currentPrefix}-dbconnect-import`}>
    <div className={`${currentPrefix}-dbconnect-import-source`}>
      <Button onClick={loadLibrary}>{text('library')}</Button>
      <Button onClick={() => pick('mypd')}>{text('mergeFile')}</Button>
      <Button onClick={() => pick('navicat')}><FormatMessage id='dbConnImport.navicat'/></Button>
      <Button onClick={() => pick('dbx')}><FormatMessage id='dbConnImport.dbx'/></Button>
      <Button onClick={() => pick('dbeaver')}><FormatMessage id='dbConnImport.dbeaver'/></Button>
      {toEntries && state.conns.length > 0
        && <Button type='primary' onClick={mergeAll}>{text('mergeAll')}</Button>}
      <span
        className={`${currentPrefix}-dbconnect-import-file`}
        title={state.file}
        onClick={() => state.file && fileExists(state.file) && showFileInFolder(state.file)}
      >
        {state.file || text('noFile')}
      </span>
    </div>
    {state.error && <div className={`${currentPrefix}-dbconnect-import-error`}>
      <FormatMessage id='dbConnImport.readError'/>{state.error}
    </div>}
    {entries && <div className={`${currentPrefix}-dbconnect-import-tip`}>{text('libraryNote')}</div>}
    {['dbx', 'dbeaver'].includes(state.source) && state.conns.length > 0
      && !state.conns.some(c => c.password)
      && <div className={`${currentPrefix}-dbconnect-import-tip`}>
        <FormatMessage id={`dbConnImport.${state.source}Password`}/>
      </div>}
    <SimpleGrid
      prefix={prefix}
      gridId={entries ? 'dbConnImport.library' : 'dbConnImport.list'}
      className={`${currentPrefix}-dbconnect-import-list`}
      rows={state.conns}
      rowKey={c => c.id}
      rowProps={c => ({
        style: resolveItemType(c, dataSource) ? { cursor: 'pointer' } : { opacity: 0.48 },
        onClick: () => choose(c),
      })}
      columns={columns}
    />
    {state.conns.length === 0 && !state.error
      && <div className={`${currentPrefix}-dbconnect-import-tip`}>
        <FormatMessage id={state.source === 'library' ? 'dbConnImport.libraryEmpty' : 'dbConnImport.empty'}/>
      </div>}
  </div>;
});
