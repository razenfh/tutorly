'use strict';
/* Readable captions for notifications and history. Built at response time and never stored,
   so the inbox and audit files keep holding only record ids. */
const KINDS = {
  lessons: ['lessons'], homework: ['homework'], requests: ['requests'], messages: ['messages'],
  payments: ['lessons', 'students'], students: ['students'],
};
const ANY = ['lessons', 'homework', 'requests', 'messages', 'students'];

const day = d => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d.slice(8) + '.' + d.slice(5, 7) + '.' + d.slice(0, 4) : '');
const line = t => {
  const s = typeof t === 'string' ? t.trim().split('\n')[0] : '';
  return s.length > 60 ? s.slice(0, 59) + '…' : s;
};
const when = r => [day(r.date), r.time].filter(Boolean).join(' ');
const details = {
  lessons: r => [when(r), line(r.topic)],
  homework: r => [line(r.text) || day(r.due)],
  requests: r => [when(r)],
  messages: r => [line(r.text)],
  students: () => [],
};

function createLabels(auth, getJournal) {
  /* group is an inbox category or a journal kind; anything else (e.g. a sync conflict) searches all kinds */
  return function label(account, ref, group) {
    const teacher = account.role === 'teacher';
    const courses = teacher ? [{ t: account.id }] : account.m || [];
    for (const course of courses) {
      const journal = getJournal(course.t);
      if (!journal) continue;
      for (const kind of KINDS[group] || ANY) {
        const r = journal.record(kind, ref);
        if (!r) continue;
        const sid = kind === 'students' ? r.id : r.studentId;
        /* a student or parent only ever sees records of their own course */
        if (!teacher && sid !== course.s) continue;
        const who = account.role === 'student' ? auth.getById(course.t) : journal.studentRec(sid);
        return [line(who?.name), ...details[kind](r)].filter(Boolean).join(' · ');
      }
    }
    return '';
  };
}

module.exports = { createLabels };
