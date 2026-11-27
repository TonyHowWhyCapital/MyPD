// A project keeps its own copy of the DDL templates. When it is opened, a template that is
// still the built-in text of an earlier release becomes the current built-in text; a template
// the user edited is left alone. scripts/supersede-templates.js records the earlier texts.
// Pure: no dom or react imports.
import builtinProject from './template/empty.json';
import superseded from './template/superseded.json';

// The interface language rewrites the Chinese comments of a template (Simplified, Traditional,
// English), so a template is compared without its CJK characters and punctuation (the
// ideographic space is a space) and with its spaces collapsed.
const CJK = /[、-〿㐀-鿿豈-﫿＀-￯]/g;
export const normalizeTemplate = text => `${text === undefined || text === null ? '' : text}`
  .replace(CJK, '').replace(/\s+/g, ' ').trim();

const lower = text => `${text === undefined || text === null ? '' : text}`.toLowerCase();

// lower-case defKey of a database -> its built-in dbDDL template
const builtinTemplates = builtinProject.profile.codeTemplates.reduce((all, template) => {
  const support = builtinProject.profile.dataTypeSupports.find(s => s.id === template.applyFor);
  return support && template.type === 'dbDDL' ? { ...all, [lower(support.defKey)]: template } : all;
}, {});
// lower-case defKey -> template name -> the normalised texts of earlier releases
const supersededTemplates = Object.keys(superseded)
  .reduce((all, defKey) => ({ ...all, [lower(defKey)]: superseded[defKey] }), {});

const upgradeTemplate = (template, supports) => {
  const support = supports.find(s => s && s.id === template.applyFor);
  const key = lower(support && support.defKey);
  const current = builtinTemplates[key];
  const earlier = supersededTemplates[key];
  if (template.type !== 'dbDDL' || !current || !earlier) {
    return template;
  }
  const stale = Object.keys(earlier).filter((name) => {
    const text = normalizeTemplate(template[name]);
    return typeof current[name] === 'string' && text !== normalizeTemplate(current[name])
      && earlier[name].includes(text);
  });
  return stale.length === 0 ? template
    : stale.reduce((next, name) => ({ ...next, [name]: current[name] }), template);
};

// -> the project with its stale built-in templates replaced; the same object when none was
export const upgradeTemplates = (dataSource) => {
  const profile = (dataSource && dataSource.profile) || {};
  const templates = profile.codeTemplates;
  if (!Array.isArray(templates)) {
    return dataSource;
  }
  const supports = Array.isArray(profile.dataTypeSupports) ? profile.dataTypeSupports : [];
  const next = templates.map(t => (t ? upgradeTemplate(t, supports) : t));
  return next.every((template, i) => template === templates[i]) ? dataSource
    : { ...dataSource, profile: { ...profile, codeTemplates: next } };
};
