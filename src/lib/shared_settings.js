// The settings of the 設定 dialog that are kept in the project file but shared by every project
// on the computer. A portable copy holds them with references to project items written as
// defKeys, so it can be applied to any project. It has the shape 匯出設定 has always written.
import * as _ from 'lodash/object';
import isEqual from 'lodash/isEqual';
import {resetHeader, emptyDictSQLTemplate, attNames} from './datasource_util';
import {DEFAULT_SEPARATOR} from './remark';

const byKey = (list, defKey) => (list || []).find(i => i.defKey === defKey);
const byId = (list, id) => (list || []).find(i => i.id === id);

// field properties that point at project items, and the list each one points into
const REFS = [
  ['domain', ds => ds.domains],
  ['refDict', ds => ds.dicts],
  ['uiHint', ds => ds.profile?.uiHint],
  ['baseType', ds => ds.dataTypeMapping?.mappings],
];

const portableField = ds => f => REFS.reduce((p, [name, list]) => ({
  ...p,
  [name]: (f[name] && byId(list(ds), f[name])?.defKey) || '',
}), _.omit(f, ['id']));

// a reference this project cannot resolve becomes '', never an id of another project
const projectField = (ds, current) => f => REFS.reduce((p, [name, list]) => ({
  ...p,
  [name]: (f[name] && byKey(list(ds), f[name])?.id) || '',
}), {...f, id: byKey(current, f.defKey)?.id || Math.uuid()});

const portableHeaders = (headers = []) => headers
  .map(h => ({
    refKey: h.refKey,
    hideInGraph: !!h.hideInGraph,
    freeze: !!h.freeze,
    enable: h.enable !== false,
    // the app names its own columns; only the extension columns carry a name of the user
    ...(attNames.includes(h.refKey) && h.value !== undefined ? {value: h.value} : {}),
  }))
  // the 欄設定 tab lists every extension column, a missing one as not enabled
  .concat(attNames.filter(a => !headers.some(h => h.refKey === a))
    .map(a => ({refKey: a, hideInGraph: true, freeze: false, enable: false})));

const compactProps = props => Object.keys(props || {}).reduce((p, k) => {
  const value = _.omitBy(props[k], v => v === '' || v === undefined || v === null);
  return Object.keys(value).length > 0 ? {...p, [k]: value} : p;
}, {});

const isDictTemplate = t => t.applyFor === 'dictSQLTemplate' && t.type === 'dbDDL';
const dictTemplate = ds => (ds.profile?.codeTemplates || []).find(isDictTemplate);

// `place` is where the 設定 dialog shows the setting (ids under `config.` of the language pack).
// `read` gives the value of a project in the form two projects compare in, `apply` writes such
// a value into a project. Ids never take part: the same value reads the same in every project.
const setIn = (object, [name, ...rest], value) => ({
  ...object,
  [name]: rest.length > 0 ? setIn(object?.[name], rest, value) : value,
});
const plain = (key, path, place, normalize) => ({
  key,
  path,
  place,
  read: ds => normalize(_.get(ds, path)),
  apply: (ds, value) => setIn(ds, path.split('.'), value),
});

// in the order of applying: the default fields point at UI hints
export const SHARED_FIELDS = [
  {
    key: 'uiHint',
    place: ['FieldConfig', 'UiHint'],
    path: 'profile.uiHint',
    read: ds => (ds.profile?.uiHint || []).map(u => ({defKey: u.defKey, defName: u.defName})),
    apply: (ds, value) => {
      const current = ds.profile?.uiHint || [];
      const shared = value.map(u => ({...byKey(current, u.defKey), ...u, id: byKey(current, u.defKey)?.id || Math.uuid()}));
      // fields of the model point at the hints, so one only this project has is kept
      const own = current.filter(u => !byKey(value, u.defKey));
      return {...ds, profile: {...ds.profile, uiHint: shared.concat(own)}};
    },
  },
  {
    key: 'entityInitFields',
    place: ['EntityInit', 'EntityInitFields'],
    path: 'profile.default.entityInitFields',
    read: ds => (ds.profile?.default?.entityInitFields || []).map(portableField(ds)),
    apply: (ds, value) => ({
      ...ds,
      profile: {
        ...ds.profile,
        default: {
          ...ds.profile?.default,
          entityInitFields: value.map(projectField(ds, ds.profile?.default?.entityInitFields)),
        },
      },
    }),
  },
  plain('entityInitProperties', 'profile.default.entityInitProperties', ['EntityInit', 'EntityBasePropertiesList'], v => v || {}),
  {
    key: 'headers',
    place: ['EntityInit', 'EntityInitColumn'],
    path: 'profile.headers',
    read: ds => portableHeaders(ds.profile?.headers),
    apply: (ds, value) => {
      const current = ds.profile?.headers || [];
      const headers = value.map(h => ({...current.find(c => c.refKey === h.refKey), ...h}));
      const next = {...ds, profile: {...ds.profile, headers}};
      const freeze = headers.some(h => !!current.find(c => c.refKey === h.refKey)?.freeze !== h.freeze);
      // the tables take the new columns the way OK in the 設定 dialog gives them
      return {
        ...next,
        entities: (next.entities || []).map(e => ({...e, headers: resetHeader(next, e, freeze)})),
      };
    },
  },
  plain('extAttrProps', 'profile.extAttrProps', ['EntityInit', 'EntityInitColumn', 'attr.editType'], compactProps),
  plain('extProps', 'profile.extProps', ['FieldConfig', 'FieldInitProp'], v => v || {}),
  // a project without a value uses the one each consumer defaults to
  plain('delimiter', 'profile.sql.delimiter', ['SystemParameter', 'SqlDelimiterLabel'], v => (v === undefined ? ';' : v)),
  plain('remarkSplit', 'profile.sql.remarkSplit', ['SystemParameter', 'remarkSplitLabel'], v => v !== false),
  plain('remarkSeparator', 'profile.sql.remarkSeparator', ['SystemParameter', 'remarkSeparatorLabel'], v => v || DEFAULT_SEPARATOR),
  plain('domainInDdl', 'profile.sql.domainInDdl', ['SystemParameter', 'domainInDdlLabel'], v => v === true),
  plain('relationType', 'profile.relationType', ['SystemParameter', 'relationType'], v => v || 'field'),
  {
    key: 'dictSQLTemplate',
    place: ['DictSQLTemplate'],
    path: 'dictSQLTemplate',
    read: ds => dictTemplate(ds)?.content || '',
    apply: (ds, content) => {
      const templates = ds.profile?.codeTemplates || [];
      return {
        ...ds,
        profile: {
          ...ds.profile,
          codeTemplates: dictTemplate(ds)
            ? templates.map(t => (isDictTemplate(t) ? {...t, content} : t))
            : templates.concat({...emptyDictSQLTemplate, content}),
        },
      };
    },
  },
];

// the dict SQL template is written whole, as 匯出設定 always did
const toPortable = {
  dictSQLTemplate: content => ({...emptyDictSQLTemplate, content}),
};
const fromPortable = {
  dictSQLTemplate: t => (typeof t === 'string' ? t : t?.content),
};

// -> the portable value of the field, undefined when the copy does not have it
const portableValue = (field, portable) => {
  const stored = _.get(portable, field.path);
  if (stored === undefined) {
    return undefined;
  }
  return (fromPortable[field.key] || (v => v))(stored);
};

export const portableSettings = dataSource => SHARED_FIELDS.reduce((p, f) => _.set(p, f.path,
  (toPortable[f.key] || (v => v))(f.read(dataSource))), {});

// A field is written only when it changes what the project reads, so applying the settings a
// project already has returns the very same object.
export const applySettings = (dataSource, portable) => SHARED_FIELDS.reduce((ds, f) => {
  const value = portableValue(f, portable);
  if (value === undefined) {
    return ds;
  }
  const next = f.apply(ds, value);
  return isEqual(f.read(next), f.read(ds)) ? ds : next;
}, dataSource);

// -> the keys of the settings that applying `portable` would change in the project
export const diffSettings = (dataSource, portable) => {
  const next = applySettings(dataSource, portable);
  return SHARED_FIELDS.filter(f => !isEqual(f.read(next), f.read(dataSource))).map(f => f.key);
};
