// Records the built-in DDL templates of an earlier revision that differ from the working copy
// in src/lib/template/superseded.json, so that a project still holding one of them gets the
// current text when it is opened (src/lib/template_upgrade.js). Then regenerates the hashes of
// the current templates that tests/template_upgrade.test.js checks.
//
// node scripts/supersede-templates.js <git-rev>
// <git-rev>: the last revision before the built-in templates changed. A template of empty.json
// that changed since is recorded as it was then, with the copies the sample projects under
// src/lib/template held of it.
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const Module = require('module');
const path = require('path');
// eslint-disable-next-line import/no-extraneous-dependencies
const babel = require('@babel/core');

const root = path.resolve(__dirname, '..');
const templateDir = 'src/lib/template';
const supersededFile = path.join(root, templateDir, 'superseded.json');
const hashFile = path.join(root, 'tests/fixtures/builtin_templates.json');

const loadModule = (file) => {
  const code = babel.transformFileSync(file, {
    babelrc: false,
    configFile: false,
    presets: [['@babel/env', { targets: { node: 'current' } }]],
  }).code;
  const m = new Module(file, module);
  m.filename = file;
  m.paths = Module._nodeModulePaths(path.dirname(file));
  m._compile(code, file);
  return m.exports;
};
const { normalizeTemplate } = loadModule(path.join(root, 'src/lib/template_upgrade.js'));

// defKey of a database -> its dbDDL template
const ddlTemplates = (project) => {
  const supports = (project.profile && project.profile.dataTypeSupports) || [];
  return ((project.profile && project.profile.codeTemplates) || []).reduce((all, template) => {
    const support = supports.find(s => s
      && (s.id === template.applyFor || s === template.applyFor));
    const defKey = support && (support.defKey || support);
    return defKey && template.type === 'dbDDL' ? { ...all, [defKey]: template } : all;
  }, {});
};
const templateNames = template => Object.keys(template).filter(k => k !== 'applyFor' && k !== 'type');
const writeJson = (file, data) => fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);

const rev = process.argv[2];
if (!rev) {
  console.error('usage: node scripts/supersede-templates.js <git-rev>');
  process.exit(1);
}
const git = args => execFileSync('git', args, { cwd: root, maxBuffer: 64 * 1024 * 1024 }).toString();
const current = ddlTemplates(JSON.parse(fs.readFileSync(path.join(root, templateDir, 'empty.json'), 'utf8')));
const currentKey = defKey => Object.keys(current)
  .find(k => k.toLowerCase() === `${defKey}`.toLowerCase());

const read = name => JSON.parse(git(['show', `${rev}:${templateDir}/${name}`]));
const samples = git(['ls-tree', '-z', '--name-only', `${rev}:${templateDir}`]).split('\0')
  .filter(name => name.endsWith('.json') && name !== 'empty.json')
  .map(read)
  .filter(project => project.profile && Array.isArray(project.profile.codeTemplates));
// a sample project carries copies of the built-in templates; they are superseded with them
const earlier = [read('empty.json')].concat(samples).map(ddlTemplates);
const builtinThen = earlier[0];

const superseded = fs.existsSync(supersededFile) ? JSON.parse(fs.readFileSync(supersededFile, 'utf8')) : {};
let added = 0;
Object.keys(builtinThen).forEach((defKey) => {
  const key = currentKey(defKey);
  const now = current[key];
  if (!now) {
    return;
  }
  templateNames(now).filter(name => normalizeTemplate(builtinThen[defKey][name])
    !== normalizeTemplate(now[name])).forEach((name) => {
    earlier.forEach((templates) => {
      const copyKey = Object.keys(templates).find(k => k.toLowerCase() === defKey.toLowerCase());
      const text = normalizeTemplate(copyKey && templates[copyKey][name]);
      const texts = ((superseded[key] || {})[name]) || [];
      if (copyKey && text !== normalizeTemplate(now[name]) && !texts.includes(text)) {
        superseded[key] = { ...superseded[key], [name]: texts.concat(text) };
        added += 1;
      }
    });
  });
});
writeJson(supersededFile, superseded);

const sha = text => crypto.createHash('sha256').update(`${text}`).digest('hex');
writeJson(hashFile, Object.keys(current).reduce((all, defKey) => ({
  ...all,
  [defKey]: templateNames(current[defKey])
    .reduce((names, name) => ({ ...names, [name]: sha(current[defKey][name]) }), {}),
}), {}));
console.log(`${added} superseded template text(s) added to ${path.relative(root, supersededFile)}`);
console.log(`hashes of the current templates written to ${path.relative(root, hashFile)}`);
