/* Ядро перевода Tutorly. Один файл для десктопа, телефона и веб-страниц сервера.
   ИСТОЧНИК ПРАВДЫ: shared/i18n.js. Копии в renderer/i18n/, server/public/i18n/ и mobile/src/i18n/
   делает `node tools/sync-locales.js`, руками их править не нужно.

   Словари лежат в locales/<язык>.json. Ключ вида «раздел.название». Склонения: ключ с суффиксом
   .one / .few / .many / .other, например "lessons.one": "{n} урок", "lessons.few": "{n} урока".
   Параметры в строке пишутся как {имя}. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.I18N = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LANGS = ['ru', 'uk', 'en'];
  var LOCALES = { ru: 'ru-RU', uk: 'uk-UA', en: 'en-GB' };
  var NAMES = { ru: 'Русский', uk: 'Українська', en: 'English' };
  var FALLBACK = 'ru';

  var dicts = {}, pref = 'auto', lang = FALLBACK, system = [], listeners = [];

  function register(code, dict) { dicts[code] = dict || {}; }

  /* Язык системы: берём первый подходящий из списка предпочтений. Всё остальное считаем английским. */
  function detect(list) {
    list = [].concat(list || []);
    for (var i = 0; i < list.length; i++) {
      var c = String(list[i] || '').toLowerCase().replace('_', '-').split('-')[0];
      if (LANGS.indexOf(c) >= 0) return c;
    }
    return 'en';
  }

  /* p: 'auto' | 'ru' | 'uk' | 'en'; systemList: языки системы (navigator.languages и т.п.) */
  function set(p, systemList) {
    pref = p === 'ru' || p === 'uk' || p === 'en' ? p : 'auto';
    if (systemList) system = [].concat(systemList);
    var next = pref === 'auto' ? detect(system) : pref;
    var changed = next !== lang;
    lang = next;
    if (changed) for (var i = 0; i < listeners.length; i++) { try { listeners[i](lang); } catch (e) { /* подписчик не должен ломать остальных */ } }
    return lang;
  }

  function onChange(fn) {
    listeners.push(fn);
    return function () { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  function fill(str, params, escape) {
    return String(str).replace(/\{(\w+)\}/g, function (m, k) {
      if (!params || params[k] == null) return m;
      return escape ? esc(params[k]) : String(params[k]);
    });
  }

  function lookup(key) {
    var d = dicts[lang];
    if (d && Object.prototype.hasOwnProperty.call(d, key)) return d[key];
    d = dicts[FALLBACK];
    if (d && Object.prototype.hasOwnProperty.call(d, key)) return d[key];
    return null;
  }

  function has(key) { return lookup(key) != null; }

  /* t('money.title'), t('money.paid', { sum: 100 }). Нет ключа: сначала русский, потом сам ключ (так сразу видно пропуск). */
  function t(key, params) {
    var s = lookup(key);
    return s == null ? key : fill(s, params, false);
  }
  /* То же, но значения параметров экранируются для HTML; сама строка перевода может содержать теги. */
  function th(key, params) {
    var s = lookup(key);
    return s == null ? esc(key) : fill(s, params, true);
  }

  /* Форма склонения числа n. Правила записаны вручную, чтобы не зависеть от Intl.PluralRules (в Hermes его может не быть). */
  function plural(code, n) {
    n = Number(n);
    if (!isFinite(n)) return 'other';
    if (code === 'en') return n === 1 ? 'one' : 'other';
    if (n % 1 !== 0) return 'other';
    n = Math.abs(n);
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return 'one';
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'few';
    return 'many';
  }

  function pick(code, key, n) {
    var d = dicts[code];
    if (!d) return null;
    var cat = plural(code, n), names = [cat, 'other', 'many', 'one'];
    for (var i = 0; i < names.length; i++) {
      var k = key + '.' + names[i];
      if (Object.prototype.hasOwnProperty.call(d, k)) return d[k];
    }
    return null;
  }

  /* tn('lessons', 5) -> «5 уроков». Параметр {n} подставляется сам. */
  function build(key, n, params, escape) {
    var s = pick(lang, key, n);
    if (s == null && lang !== FALLBACK) s = pick(FALLBACK, key, n);
    if (s == null) return escape ? esc(key) : key;
    return fill(s, Object.assign({ n: n }, params || {}), escape);
  }
  function tn(key, n, params) { return build(key, n, params, false); }
  function thn(key, n, params) { return build(key, n, params, true); }

  /* ---- форматы дат, чисел и сортировки для текущего языка ----
     Объекты Intl кэшируются: календарь вызывает форматтеры десятки раз за отрисовку. Если Intl недоступен
     (старый движок), возвращаются простые запасные значения, а не ошибка. */
  var cache = {};
  function intl(kind, opts) {
    var key = lang + '|' + kind + '|' + JSON.stringify(opts || {});
    if (cache[key] !== undefined) return cache[key];
    var o = null;
    try { o = new Intl[kind](LOCALES[lang], opts); } catch (e) { o = null; }
    cache[key] = o;
    return o;
  }
  function capFirst(s) { s = String(s); return s.charAt(0).toUpperCase() + s.slice(1); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  var fmt = {
    /* «10 декабря», «10 грудня», «10 December» */
    dayMonth: function (d) { var f = intl('DateTimeFormat', { day: 'numeric', month: 'long' }); return f ? f.format(d) : d.getDate() + '.' + pad2(d.getMonth() + 1); },
    /* «10 дек», «10 груд», «10 Dec»: точка после сокращения убирается */
    dayMonthShort: function (d) { var f = intl('DateTimeFormat', { day: 'numeric', month: 'short' }); return f ? f.format(d).replace(/\./g, '') : d.getDate() + '.' + pad2(d.getMonth() + 1); },
    /* «Четверг», «Четвер», «Thursday» */
    weekday: function (d) { var f = intl('DateTimeFormat', { weekday: 'long' }); return f ? capFirst(f.format(d)) : String(d.getDay()); },
    /* «Пн», «Пн», «Mon» для конкретной даты */
    weekdayShort: function (d) { var f = intl('DateTimeFormat', { weekday: 'short' }); return f ? capFirst(f.format(d)) : String(d.getDay()); },
    /* заголовки календаря, неделя с понедельника */
    weekdaysShort: function () { var out = []; for (var i = 0; i < 7; i++) out.push(fmt.weekdayShort(new Date(2024, 0, 1 + i))); return out; },
    /* «Декабрь», «Грудень», «December» (именительный падеж, для заголовка месяца) */
    month: function (d) { var f = intl('DateTimeFormat', { month: 'long' }); return f ? capFirst(f.format(d)) : String(d.getMonth() + 1); },
    number: function (n) { var f = intl('NumberFormat'); return f ? f.format(n) : String(n); },
    /* Деньги: «1 500 ₴» в русском и украинском; в английском знак валюты перед числом («₴1,500»), а слово (UAH) после */
    money: function (n, cur) {
      cur = cur == null ? '' : String(cur);
      var num = fmt.number(n);
      if (!cur) return num;
      return lang === 'en' && cur.length === 1 ? cur + num : num + '\u00A0' + cur;
    },
    /* сравнение строк для сортировки (имена учеников) */
    compare: function (a, b) {
      var f = intl('Collator');
      return f ? f.compare(String(a), String(b)) : (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
    },
  };

  return {
    fmt: fmt,
    LANGS: LANGS, LOCALES: LOCALES, NAMES: NAMES,
    register: register, detect: detect, set: set, onChange: onChange,
    current: function () { return lang; },
    pref: function () { return pref; },
    locale: function () { return LOCALES[lang]; },
    has: has, t: t, th: th, tn: tn, thn: thn, plural: plural, esc: esc,
  };
});
