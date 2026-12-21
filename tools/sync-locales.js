#!/usr/bin/env node
/* Проверяет словари из locales/*.json и раскладывает их по платформам.

   node tools/sync-locales.js           проверить и записать файлы
   node tools/sync-locales.js --check   только проверить (словари и актуальность скопированных файлов), ничего не писать

   Что копируется:
     shared/i18n.js      -> renderer/i18n/i18n.js, server/public/i18n/i18n.js, mobile/src/i18n/core.js
     shared/i18n-web.js  -> server/public/i18n/web.js
     locales/<код>.json  -> renderer/i18n/<код>.js, server/public/i18n/<код>.js  (I18N.register)
                            mobile/src/i18n/<код>.js                              (export default)
   У десктопа строгая политика CSP (скрипты только свои), у Expo свои правила, поэтому словари
   превращаются в обычные .js, а не читаются как JSON. */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LANGS = ['ru', 'uk', 'en'];
const PLURAL = /^(.*)\.(one|few|many|other)$/;
const NEED = { ru: ['one', 'few', 'many'], uk: ['one', 'few', 'many'], en: ['one', 'other'] };

function load() {
  const out = {};
  LANGS.forEach((l) => { out[l] = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', l + '.json'), 'utf8')); });
  return out;
}

/* Разбор словаря: простые ключи и группы склонений (по базе ключа) */
function units(dict) {
  const u = {};
  Object.keys(dict).forEach((k) => {
    const m = PLURAL.exec(k);
    const base = m ? m[1] : k;
    (u[base] = u[base] || { plural: !!m, forms: {} });
    if (m) u[base].forms[m[2]] = dict[k]; else u[base].forms._ = dict[k];
  });
  return u;
}
function params(forms) {
  const s = new Set();
  Object.keys(forms).forEach((f) => { String(forms[f]).replace(/\{(\w+)\}/g, (m, k) => { if (k !== 'n') s.add(k); return m; }); });
  return [...s].sort().join(',');
}

function validate(dicts) {
  const errors = [];
  const U = {};
  LANGS.forEach((l) => {
    U[l] = units(dicts[l]);
    Object.keys(dicts[l]).forEach((k) => {
      const v = dicts[l][k];
      if (typeof v !== 'string' || !v.trim()) errors.push(l + ': пустое или не строковое значение у «' + k + '»');
    });
  });
  const all = new Set();
  LANGS.forEach((l) => Object.keys(U[l]).forEach((k) => all.add(k)));
  all.forEach((k) => {
    LANGS.forEach((l) => { if (!U[l][k]) errors.push(l + ': нет ключа «' + k + '»'); });
    const present = LANGS.filter((l) => U[l][k]);
    present.forEach((l) => {
      const un = U[l][k];
      if (un.plural) NEED[l].forEach((f) => { if (un.forms[f] == null) errors.push(l + ': у «' + k + '» нет формы .' + f); });
      if (un.plural !== U[present[0]][k].plural) errors.push('«' + k + '»: в одних языках склонение, в других обычная строка');
    });
    const ps = present.map((l) => params(U[l][k].forms));
    if (new Set(ps).size > 1) errors.push('«' + k + '»: разные параметры {…} в языках: ' + present.map((l, i) => l + '=[' + ps[i] + ']').join(' '));
  });
  /* алфавиты: ловят вставленный не тот язык */
  Object.keys(dicts.en).forEach((k) => { if (/[А-Яа-яЁёІіЇїЄєҐґ]/.test(dicts.en[k])) errors.push('en: кириллица в «' + k + '»'); });
  Object.keys(dicts.uk).forEach((k) => { if (/[ЫыЭэЁёЪъ]/.test(dicts.uk[k])) errors.push('uk: русская буква (ы э ё ъ) в «' + k + '»'); });
  Object.keys(dicts.ru).forEach((k) => { if (/[ІіЇїЄєҐґ]/.test(dicts.ru[k])) errors.push('ru: украинская буква (і ї є ґ) в «' + k + '»'); });
  return errors;
}

const jsonBody = (d) => JSON.stringify(d, null, 2);
const HEAD = (l) => '/* Сгенерировано tools/sync-locales.js из locales/' + l + '.json. Не править руками. */\n';

function expected(dicts) {
  const files = {};
  const core = fs.readFileSync(path.join(ROOT, 'shared', 'i18n.js'), 'utf8');
  const web = fs.readFileSync(path.join(ROOT, 'shared', 'i18n-web.js'), 'utf8');
  files['renderer/i18n/i18n.js'] = core;
  files['server/public/i18n/i18n.js'] = core;
  files['mobile/src/i18n/core.js'] = core;
  files['server/public/i18n/web.js'] = web;
  LANGS.forEach((l) => {
    const reg = HEAD(l) + 'I18N.register(' + JSON.stringify(l) + ', ' + jsonBody(dicts[l]) + ');\n';
    files['renderer/i18n/' + l + '.js'] = reg;
    files['server/public/i18n/' + l + '.js'] = reg;
    files['mobile/src/i18n/' + l + '.js'] = HEAD(l) + 'export default ' + jsonBody(dicts[l]) + ';\n';
  });
  return files;
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const dicts = load();
  const errors = validate(dicts);
  if (errors.length) { console.error('Ошибки в словарях:\n - ' + errors.join('\n - ')); process.exit(1); }
  const files = expected(dicts);
  const stale = [];
  Object.keys(files).forEach((rel) => {
    const p = path.join(ROOT, rel);
    const cur = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
    if (cur !== null && cur.replace(/\r\n/g, '\n') === files[rel].replace(/\r\n/g, '\n')) return;
    stale.push(rel);
    if (!checkOnly) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, files[rel]); }
  });
  const n = Object.keys(dicts.ru).length;
  if (checkOnly && stale.length) { console.error('Устарели (запустите node tools/sync-locales.js):\n - ' + stale.join('\n - ')); process.exit(1); }
  console.log('Словари в порядке: ' + n + ' ключей в ' + LANGS.length + ' языках.' + (checkOnly ? '' : ' Обновлено файлов: ' + stale.length + '.'));
}

if (require.main === module) main();
module.exports = { validate, units, expected, load };
