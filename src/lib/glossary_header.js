import { GLOSSARY_KEY } from './glossary';

// The business term column of the field grid in the headers of a project. Projects made
// before it existed do not list it: it is added when a project is opened, after the
// comment column, or last when that one is missing. A project that already lists it comes
// back as it is (the same object).
const addGlossaryHeader = (headers, extra = {}) => {
  if (!Array.isArray(headers) || headers.some(h => h && h.refKey === GLOSSARY_KEY)) {
    return headers;
  }
  const index = headers.findIndex(h => h && h.refKey === 'comment');
  const next = [...headers];
  next.splice(index < 0 ? next.length : index + 1, 0, {
    refKey: GLOSSARY_KEY,
    hideInGraph: true,
    freeze: false,
    ...extra,
  });
  return next;
};

const listed = headers => Array.isArray(headers) && headers.length > 0;

export const ensureGlossaryHeader = (dataSource) => {
  const profileHeaders = dataSource && dataSource.profile && dataSource.profile.headers;
  const entities = (dataSource && dataSource.entities) || [];
  const needProfile = listed(profileHeaders)
    && addGlossaryHeader(profileHeaders) !== profileHeaders;
  const needEntity = entities.some(e => e && listed(e.headers)
    && addGlossaryHeader(e.headers) !== e.headers);
  if (!needProfile && !needEntity) {
    return dataSource;
  }
  return {
    ...dataSource,
    profile: needProfile ? {
      ...dataSource.profile,
      headers: addGlossaryHeader(profileHeaders, { enable: true }),
    } : dataSource.profile,
    entities: needEntity ? entities.map(e => (e && listed(e.headers)
      ? { ...e, headers: addGlossaryHeader(e.headers) } : e)) : entities,
  };
};
