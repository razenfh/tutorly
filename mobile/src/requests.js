(function(root){
'use strict';
/* Ответ учителя на просьбу перенести урок. Возвращает записи, которые надо сохранить вместе, или null, если отвечать уже не на что:
   запрос закрыт либо урок отменён, проведён или удалён. Тогда ученик не должен увидеть «учитель перенёс урок». */
function answerRequest(q, lesson, status, reply, newId) {
  if (!q || q.status !== 'pending') return null;
  const answer = ['requests', Object.assign({}, q, { status: status, reply: reply })];
  if (status !== 'accepted') return [answer];
  if (!lesson || lesson.status !== 'planned') return null;
  const moved = Object.assign({}, lesson, { id: newId, date: q.date, time: q.time, status: 'planned', paid: !!lesson.paid, note: '', reason: '', movedTo: '', movedToTime: '', movedFrom: lesson.date, movedFromTime: lesson.time, board: false });
  delete moved.room;
  return [['lessons', Object.assign({}, lesson, { status: 'cancelled', paid: false, reason: q.reason, movedTo: q.date, movedToTime: q.time })], ['lessons', moved], answer];
}
if(typeof module!=='undefined')module.exports={answerRequest};else root.answerRequest=answerRequest;
})(globalThis);
