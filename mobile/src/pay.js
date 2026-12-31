(function(root){
'use strict';
// Расчёт оплаты. Сумма плюс остаток прошлых оплат (student.credit) закрывает неоплаченные уроки по порядку:
// сначала проведённые, потом запланированные, внутри каждой группы от старых к новым. Каждый урок берётся по своей цене.
// Если на очередной урок не хватает, расчёт останавливается; остаток запоминается у ученика (credit).
// Деньги считаются в копейках, чтобы не копились ошибки дробей.
function payPlan(student, lessons, amount) {
  const cents = (v) => Math.round((Number(v) || 0) * 100);
  let pool = cents(student && student.credit) + cents(amount);
  const list = lessons
    .filter((l) => l.studentId === student.id && !l.paid && l.status !== 'cancelled' && cents(l.price) > 0)
    .sort((a, b) => ((a.status === 'done' ? 0 : 1) - (b.status === 'done' ? 0 : 1)) || String(a.date + ' ' + a.time).localeCompare(String(b.date + ' ' + b.time)));
  const take = [];
  for (const l of list) {
    const c = cents(l.price);
    if (pool < c) break;
    pool -= c;
    take.push(l);
  }
  const next = list[take.length];
  return { lessons: take, rest: pool / 100, left: list.length - take.length, short: next ? (cents(next.price) - pool) / 100 : 0 };
}

/* Сумма или число из поля ввода. Телефоны с русской и украинской раскладкой дают запятую, люди пишут «1 500,50».
   Пустое поле: 0. Непонятный ввод: NaN, а не «сколько удалось прочитать». Больше двух знаков после запятой тоже NaN:
   «1,500» может значить и полтора, и полторы тысячи. */
function parseAmount(text) {
  let s = String(text == null ? '' : text).replace(/[\s\u00a0\u202f'’]/g, '');
  if (!s) return 0;
  const decimal = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  if (decimal >= 0) {
    const whole = s.slice(0, decimal), other = s[decimal] === ',' ? '.' : ',';
    if (/[.,]/.test(whole)) { // разделители тысяч: только другой знак и только по три цифры
      if (!(new RegExp('^-?\\d{1,3}(?:\\' + other + '\\d{3})+$')).test(whole)) return NaN;
    }
    s = whole.replace(/[.,]/g, '') + '.' + s.slice(decimal + 1);
  }
  return /^-?(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(s) ? Number(s) : NaN;
}

if(typeof module!=='undefined')module.exports={payPlan,parseAmount};else root.payPlan=payPlan;
})(globalThis);
