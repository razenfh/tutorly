// Мост к переводам для модулей без React (api, journal, notifyPlan): их можно проверять в Node отдельно.
// App.js вызывает setI18N(I18N) при старте. Пока он не вызван, tr возвращает запасной текст или сам ключ.
let I = null;
export const setI18N = (i) => { I = i; };
export const tr = (k, p, fallback) => (I && I.has(k) ? I.t(k, p) : (fallback != null ? fallback : k));
export const trn = (k, n, p) => (I ? I.tn(k, n, p) : String(n));
