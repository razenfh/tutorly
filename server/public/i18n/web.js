/* Выбор языка для страниц, которые отдаёт сервер (страница ученика, доска).
   Источник правды: shared/i18n-web.js; копию в server/public/i18n/web.js делает tools/sync-locales.js.
   Порядок: ?lang=ru|uk|en в адресе (не запоминается) → сохранённый выбор → язык браузера. */
(function () {
  'use strict';
  var KEY = 'lang-pref-v1';
  function fromUrl() {
    try { var m = location.search.match(/[?&]lang=(ru|uk|en)(?:&|$)/); return m ? m[1] : ''; } catch (e) { return ''; }
  }
  function get() {
    try { var v = localStorage.getItem(KEY); return v === 'ru' || v === 'uk' || v === 'en' ? v : 'auto'; } catch (e) { return 'auto'; }
  }
  function apply() {
    I18N.set(fromUrl() || get(), navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]);
    document.documentElement.lang = I18N.current();
  }
  function set(p) {
    try { if (p === 'ru' || p === 'uk' || p === 'en') localStorage.setItem(KEY, p); else localStorage.removeItem(KEY); } catch (e) { /* без хранилища язык сменится до перезагрузки */ }
    apply();
  }
  I18N.web = { get: get, set: set, apply: apply };
  apply();
})();
