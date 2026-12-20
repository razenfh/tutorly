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

if(typeof module!=='undefined')module.exports={payPlan};else root.payPlan=payPlan;
})(globalThis);
