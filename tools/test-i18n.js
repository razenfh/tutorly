#!/usr/bin/env node
/* Тесты ядра перевода и проверки словарей: node tools/test-i18n.js */
'use strict';
const assert = require('assert');
const I18N = require('../shared/i18n.js');
const { validate } = require('./sync-locales.js');

/* ---- склонения: ru/uk три формы, en две ---- */
const ruCases = { 0: 'many', 1: 'one', 2: 'few', 3: 'few', 4: 'few', 5: 'many', 9: 'many', 10: 'many', 11: 'many', 12: 'many', 13: 'many', 14: 'many', 15: 'many', 19: 'many', 20: 'many', 21: 'one', 22: 'few', 24: 'few', 25: 'many', 100: 'many', 101: 'one', 102: 'few', 111: 'many', 112: 'many', 121: 'one', 1000: 'many', 1001: 'one' };
['ru', 'uk'].forEach((l) => Object.keys(ruCases).forEach((n) => assert.strictEqual(I18N.plural(l, +n), ruCases[n], l + ' ' + n)));
assert.strictEqual(I18N.plural('ru', 1.5), 'other');
assert.strictEqual(I18N.plural('ru', -1), 'one');
assert.strictEqual(I18N.plural('ru', NaN), 'other');
assert.strictEqual(I18N.plural('en', 1), 'one');
[0, 2, 5, 11, 21, 1.5].forEach((n) => assert.strictEqual(I18N.plural('en', n), 'other', 'en ' + n));

/* ---- определение языка ---- */
assert.strictEqual(I18N.detect(['uk-UA', 'en-US']), 'uk');
assert.strictEqual(I18N.detect(['ru_RU']), 'ru');
assert.strictEqual(I18N.detect(['en-GB']), 'en');
assert.strictEqual(I18N.detect(['de-DE', 'ru-RU']), 'ru', 'берётся первый знакомый язык из списка');
assert.strictEqual(I18N.detect(['de-DE', 'fr']), 'en', 'неизвестное считаем английским');
assert.strictEqual(I18N.detect([]), 'en');
assert.strictEqual(I18N.detect(undefined), 'en');
assert.strictEqual(I18N.detect(['']), 'en');

/* ---- словари для теста ---- */
I18N.register('ru', { 'a': 'Привет, {name}', 'only.ru': 'только русский', 'html': '<b>{name}</b>', 'n.one': '{n} урок', 'n.few': '{n} урока', 'n.many': '{n} уроков', 'x.many': 'много {n}' });
I18N.register('uk', { 'a': 'Привіт, {name}', 'n.one': '{n} урок', 'n.few': '{n} уроки', 'n.many': '{n} уроків' });
I18N.register('en', { 'a': 'Hello, {name}', 'n.one': '{n} lesson', 'n.other': '{n} lessons', 'x.other': 'many {n}' });

I18N.set('ru', []);
assert.strictEqual(I18N.current(), 'ru');
assert.strictEqual(I18N.t('a', { name: 'Аня' }), 'Привет, Аня');
assert.strictEqual(I18N.t('a'), 'Привет, {name}', 'нет параметра: оставляем {name}, видно сразу');
assert.strictEqual(I18N.t('нет.такого'), 'нет.такого', 'нет ключа: возвращаем ключ');
assert.strictEqual(I18N.th('html', { name: '<i>&"x"</i>' }), '<b>&lt;i&gt;&amp;&quot;x&quot;&lt;/i&gt;</b>', 'th экранирует параметры, но не шаблон');
assert.strictEqual(I18N.t('html', { name: '<i>' }), '<b><i></b>', 't ничего не экранирует');
assert.strictEqual(I18N.tn('n', 1), '1 урок');
assert.strictEqual(I18N.tn('n', 3), '3 урока');
assert.strictEqual(I18N.tn('n', 11), '11 уроков');
assert.strictEqual(I18N.tn('n', 21), '21 урок');

/* ---- переключение языка, подписчики, запасной язык ---- */
let seen = [];
const off = I18N.onChange((l) => seen.push(l));
I18N.set('uk', []);
assert.strictEqual(I18N.t('a', { name: 'Аня' }), 'Привіт, Аня');
assert.strictEqual(I18N.tn('n', 2), '2 уроки');
assert.strictEqual(I18N.tn('n', 5), '5 уроків');
assert.strictEqual(I18N.t('only.ru'), 'только русский', 'нет перевода: показываем русский, а не ключ');
assert.strictEqual(I18N.tn('x', 5), 'много 5', 'форма склонения тоже берётся из запасного языка');
I18N.set('uk', []); // тот же язык: подписчиков не дёргаем
I18N.set('en', []);
assert.strictEqual(I18N.tn('n', 1), '1 lesson');
assert.strictEqual(I18N.tn('n', 2), '2 lessons');
assert.strictEqual(I18N.tn('x', 3), 'many 3', 'запасной русский: категорию считаем по правилам словаря, из которого берём');
assert.strictEqual(I18N.locale(), 'en-GB');
assert.deepStrictEqual(seen, ['uk', 'en'], 'подписчики вызываются только при реальной смене языка');
off(); I18N.set('ru', []);
assert.deepStrictEqual(seen, ['uk', 'en'], 'после отписки не вызывается');

/* ---- auto и неверные значения ---- */
I18N.set('auto', ['uk-UA']); assert.strictEqual(I18N.current(), 'uk'); assert.strictEqual(I18N.pref(), 'auto');
I18N.set('auto', ['de']); assert.strictEqual(I18N.current(), 'en');
I18N.set('klingon', ['ru']); assert.strictEqual(I18N.pref(), 'auto'); assert.strictEqual(I18N.current(), 'ru', 'неизвестное значение = auto');
I18N.set('auto');
assert.strictEqual(I18N.current(), 'ru', 'язык системы запоминается между вызовами');

/* ---- защита от ключей из прототипа ---- */
I18N.set('ru', []);
assert.strictEqual(I18N.t('toString'), 'toString');
assert.strictEqual(I18N.t('__proto__'), '__proto__');

/* ---- форматирование (fmt) ---- */
const D = new Date(2026, 11, 10); // четверг, 10 декабря
const nb = (x) => String(x).replace(/[\u00a0\u202f]/g, ' ');
I18N.set('ru', []);
assert.strictEqual(I18N.fmt.dayMonth(D), '10 декабря');
assert.strictEqual(I18N.fmt.dayMonthShort(D), '10 дек');
assert.strictEqual(I18N.fmt.weekday(D), 'Четверг');
assert.strictEqual(I18N.fmt.month(D), 'Декабрь');
assert.deepStrictEqual(I18N.fmt.weekdaysShort(), ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']);
assert.strictEqual(nb(I18N.fmt.number(1500)), '1 500');
assert.strictEqual(nb(I18N.fmt.money(1500, '₴')), '1 500 ₴');
I18N.set('uk', []);
assert.strictEqual(I18N.fmt.dayMonth(D), '10 грудня');
assert.strictEqual(I18N.fmt.weekday(D), 'Четвер');
assert.deepStrictEqual(I18N.fmt.weekdaysShort(), ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд']);
assert.deepStrictEqual(['Ірина', 'Ігор', 'Іван', 'Андрій', 'Євген', 'Яна'].sort(I18N.fmt.compare), ['Андрій', 'Євген', 'Іван', 'Ігор', 'Ірина', 'Яна']);
I18N.set('en', []);
assert.strictEqual(I18N.fmt.dayMonth(D), '10 December');
assert.strictEqual(I18N.fmt.weekday(D), 'Thursday');
assert.deepStrictEqual(I18N.fmt.weekdaysShort(), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
assert.strictEqual(I18N.fmt.number(1500), '1,500');
assert.strictEqual(I18N.fmt.money(1500, '₴'), '₴1,500');
assert.strictEqual(nb(I18N.fmt.money(1500, 'UAH')), '1,500 UAH');

/* ---- проверка словарей (validate) ---- */
const good = { ru: { 'k': 'a {x}', 'p.one': '{n} шт', 'p.few': '{n} шт', 'p.many': '{n} шт' }, uk: { 'k': 'а {x}', 'p.one': '{n} шт', 'p.few': '{n} шт', 'p.many': '{n} шт' }, en: { 'k': 'a {x}', 'p.one': '{n} pc', 'p.other': '{n} pcs' } };
assert.deepStrictEqual(validate(good), []);
const clone = (o) => JSON.parse(JSON.stringify(o));
const errs = (mut) => { const d = clone(good); mut(d); return validate(d).join(' | '); };
assert(/нет ключа «k»/.test(errs((d) => { delete d.uk.k; })));
assert(/нет формы \.few/.test(errs((d) => { delete d.uk['p.few']; })));
assert(/нет формы \.other/.test(errs((d) => { delete d.en['p.other']; })));
assert(/разные параметры/.test(errs((d) => { d.en.k = 'a {y}'; })));
assert(/кириллица/.test(errs((d) => { d.en.k = 'a {x} привет'; })));
assert(/русская буква/.test(errs((d) => { d.uk.k = 'это {x}'; })));
assert(/украинская буква/.test(errs((d) => { d.ru.k = 'їжак {x}'; })));
assert(/пустое/.test(errs((d) => { d.en.k = ' '; })));
assert(!/параметры/.test(errs((d) => { d.ru['p.one'] = 'один'; })), 'в форме one можно опустить {n}');

/* ---- настоящие словари проходят проверку ---- */
assert.deepStrictEqual(validate(require('./sync-locales.js').load()), []);

console.log('i18n: все тесты пройдены');
