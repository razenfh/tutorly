import React, { useEffect, useMemo, useReducer, useRef, useState, useCallback } from 'react';
import { View, Alert, Share, AppState, BackHandler, ActivityIndicator, Pressable, Text } from 'react-native';
import { HomeworkPhotos, uploadPhotos } from './HomeworkPhotos';
import {AccountTools} from './AccountTools';
import { ProfileLines, Avatar } from './Profile';
import NetInfo from '@react-native-community/netinfo';
import { createJournal } from './journal';
import { bytes, newCode, newKey, showCode } from './rand';
import { Screen, Skeleton, T, H1, H3, Card, Btn, Field, Chip, Err, Pick, Check, row, useTheme, ThemePick } from './ui';
import { Board } from './screens';
import { NotifyPick } from './NotifyPick';
import { FeedbackCard, askFeedback } from './Feedback';
import { LangPick } from './LangPick';
import I18N from './i18n';
const {payPlan,parseAmount}=require('./pay');
const {answerRequest}=require('./requests');
const {applyForm}=require('./replica');
import { initNotifications, syncNotifications } from './notify';
import { loadSchedMode, saveSchedMode } from './store';
import { ymd, parseYmd, dayTime, fmtShort, fmtDM, byStart, lessonStart, lessonEnd, endTime, nextDays, dayChip, normTime } from './util';
const tr = (k, p) => I18N.t(k, p);

const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; }; // числа из журнала; то, что ввёл человек, читает parseAmount
const money = (n) => I18N.fmt.number(Math.round(num(n) * 100) / 100);
/* Поле с числом: пока текст не трогали, остаётся точное значение из записи */
function useNumber(value) {
  const [text, setText] = useState(value === 0 || value ? String(value) : '');
  const first = useRef({ text, value }).current;
  return [text, setText, text === first.text ? num(first.value) : parseAmount(text)];
}
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const startOfWeek = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); const wd = (x.getDay() + 6) % 7; return addDays(x, -wd); };
const isPast = (l) => lessonEnd(l) < new Date();
const reasons = () => [1, 2, 3, 4, 5].map((i) => tr('rs.' + i));

export default function TeacherApp({ acct, api, onLogout, onPassword, onProfile }) {
  const t = useTheme();
  const J = useMemo(() => createJournal(api, bytes, acct), [api,acct]);
  const [, force] = useReducer((x) => x + 1, 0);
  const [tab, setTab] = useState('schedule');
  const [week, setWeek] = useState(startOfWeek(new Date()));
  const [mode, setModeState] = useState('list');
  const [cal, setCal] = useState(monthStart(new Date()));
  const [sel, setSel] = useState(ymd(new Date()));
  useEffect(() => { loadSchedMode().then(setModeState); }, []);
  const setMode = useCallback((m) => { setModeState(m); saveSchedMode(m); }, []);
  const [stack, setStack] = useState([]);
  const S = J.S;

  useEffect(() => J.subscribe(force), [J]);
  useEffect(() => { initNotifications(); }, []);
  /* пересчитываем напоминания после каждого обновления данных (с паузой, чтобы не дёргать телефон) */
  useEffect(() => {
    if (!J.st || !J.st.loaded) return undefined;
    const tm = setTimeout(() => syncNotifications({ role: 'teacher', S: S }), 1500);
    return () => clearTimeout(tm);
  });
  useEffect(() => {
    J.refresh();
    const unsub=NetInfo.addEventListener(net=>{if(net.isConnected && AppState.currentState==='active')J.refresh()});
    const iv = setInterval(() => { if (AppState.currentState === 'active') J.refresh(); }, 60000);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') J.refresh(); });
    return () => { clearInterval(iv); unsub(); sub.remove(); J.clear(); };
  }, [J]);
  const push = useCallback((s) => setStack((st) => st.concat([s])), []);
  const pop = useCallback(() => setStack((st) => st.slice(0, -1)), []);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { if (stack.length) { pop(); return true; } return false; });
    return () => sub.remove();
  }, [stack.length, pop]);

  const act = useCallback(async (p, okText) => {
    try { await p; if (okText) Alert.alert(okText); return true; }
    catch (e) { if (e.code !== 'expired') Alert.alert(tr('m.fail'), e.message || tr('net.noConn')); return false; }
  }, []);

  const students = () => Object.values(S.students).sort((a, b) => I18N.fmt.compare(a.name, b.name));
  const activeStudents = () => students().filter((s) => !s.archived);
  const lessons = () => Object.values(S.lessons);
  const stuName = (id) => (S.students[id] && S.students[id].name) || tr('m.noStudent');
  const pending = () => Object.values(S.requests).filter((q) => q.status === 'pending' && S.lessons[q.lessonId] && S.students[q.studentId]).sort((a, b) => (a.created || 0) - (b.created || 0));
  const ctx = { J, S, api, acct, act, push, pop, students, activeStudents, lessons, stuName, pending, setTab, setWeek, mode, setMode, cal, setCal, sel, setSel };

  const top = stack[stack.length - 1];
  if (top) {
    const p = { ctx, s: top };
    switch (top.n) {
      case 'lesson': return <LessonForm {...p} />;
      case 'move': return <MoveForm {...p} />;
      case 'requests': return <Requests {...p} />;
      case 'student': return <StudentForm {...p} />;
      case 'course': return <CourseScreen {...p} />;
      case 'hw': return <HwForm {...p} />;
      case 'board': return <TeacherBoard {...p} />;
      case 'hwboard': return <TeacherHwBoard {...p} />;
      case 'pay': return <PayForm {...p} />;
      case 'settings': return <Settings {...p} onLogout={onLogout} onPassword={onPassword} onProfile={onProfile} />;
      default: return null;
    }
  }
  if(!J.st.loaded && !J.st.error) return <Screen><Skeleton /></Screen>;
  const TABS = [['schedule', tr('tab.schedule')], ['students', tr('tab.students')], ['money', tr('tab.money')], ['homework', tr('tab.homework')]];
  const unmarked = lessons().filter((l) => l.status === 'planned' && isPast(l)).length;
  const debtN = lessons().filter((l) => l.status === 'done' && !l.paid).length;
  const check = Object.values(S.homework).filter((h) => h.status === 'submitted').length;
  const badge = { schedule: unmarked + pending().length, money: debtN, homework: check, students: 0 };
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ flex: 1 }}>
        {tab === 'schedule' ? <Schedule ctx={ctx} week={week} /> : null}
        {tab === 'students' ? <Students ctx={ctx} /> : null}
        {tab === 'money' ? <Money ctx={ctx} /> : null}
        {tab === 'homework' ? <Homework ctx={ctx} /> : null}
      </View>
      <View style={{ flexDirection: 'row', borderTopWidth: 1, borderTopColor: t.line, backgroundColor: t.surface, paddingBottom: 20 }}>
        {TABS.map(([id, title]) => (
          <Pressable key={id} onPress={() => setTab(id)} style={{ flex: 1, minHeight: 56, alignItems: 'center', justifyContent: 'center' }} accessibilityRole="tab" accessibilityState={{ selected: tab === id }}>
            <Text style={{ color: tab === id ? t.accent : t.muted, fontWeight: tab === id ? '800' : '600', fontSize: 13 }}>{title + (badge[id] ? ' ·' + badge[id] : '')}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function Top({ ctx, title }) {
  const { J } = ctx;
  return (
    <View style={[row, { justifyContent: 'space-between' }]}>
      <H1>{title}</H1>
      <View style={row}>
        {J.st.busy ? <ActivityIndicator /> : null}
        {J.pending()>0 ? <Btn small title={(Object.keys(J.S.sync.conflicts).length?tr('modern.conflicts'):tr('modern.pending'))+' '+J.pending()} onPress={()=>ctx.push({n:'settings'})}/> : null}
        <Btn small title="✉" onPress={askFeedback} />
        <Btn small title="⚙" onPress={() => ctx.push({ n: 'settings' })} />
      </View>
    </View>
  );
}
function ErrBar({ ctx }) {
  const n = ctx.J.rejected().length;
  return <>{ctx.J.st.error ? <Err>{tr('m.noSync', { err: ctx.J.st.error })}</Err> : null}
    {n ? <Btn small title={tr('sync.rejected') + ' · ' + n} onPress={() => ctx.push({ n: 'settings' })} /> : null}</>;
}
/* записи, которые сервер не принял: остальное синхронизируется, а эти ждут исправления */
const REJ_FORM = { students: 'student', lessons: 'lesson', homework: 'hw' };
function Rejected({ ctx }) {
  const list = ctx.J.rejected();
  if (!list.length) return null;
  return <Card><T bold>{tr('sync.rejected')}</T><T muted size={13}>{tr('sync.rejectedHint')}</T>
    {list.map(({ key, error }) => {
      const [kind, id] = key.split('/'), r = ctx.J.current(key);
      const title = !r ? kind : kind === 'students' ? r.name : ctx.stuName(r.studentId) + ' · ' + (kind === 'lessons' ? r.date + ' ' + r.time : String(r.text || r.reason || '').slice(0, 80));
      return <View key={key} style={{ gap: 6 }}><T>{title}</T><T muted size={13}>{tr(error === 'photo' ? 'sync.rejPhoto' : 'sync.rejInvalid')}</T>
        {r && REJ_FORM[kind] ? <Btn small title={tr('sync.open')} onPress={() => ctx.push({ n: REJ_FORM[kind], id })} /> : null}</View>;
    })}
  </Card>;
}

/* ---------- расписание ---------- */

const monthStart = (d) => new Date(d.getFullYear(), d.getMonth(), 1);

/* Сетка месяца: в клетке число и цветные точки уроков (до четырёх) */
function MonthGrid({ month, sel, byDay, onSelect }) {
  const t = useTheme();
  const mo = month.getMonth(), todayK = ymd(new Date());
  const first = startOfWeek(month), end = addDays(startOfWeek(new Date(month.getFullYear(), mo + 1, 0)), 6);
  const cells = [];
  for (let d = first; d <= end; d = addDays(d, 1)) cells.push(d);
  const marker = l => {
    if(l.status==='cancelled')return {height:2,backgroundColor:t.muted};
    if(l.status==='done'&&l.paid)return {backgroundColor:t.accent};
    if(l.status==='done'||isPast(l))return {borderWidth:1.5,borderRadius:1,borderColor:t.ink};
    return {backgroundColor:t.muted};
  };
  return (
    <View style={{ borderWidth: 1, borderColor: t.line, borderRadius: 10, backgroundColor: t.surface, overflow: 'hidden' }}>
      <View style={{ flexDirection: 'row' }}>
        {I18N.fmt.weekdaysShort().map((w) => <View key={w} style={{ width: '14.2857%', paddingVertical: 6, alignItems: 'center' }}><T muted size={11} bold>{w}</T></View>)}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {cells.map((d) => {
          const k = ymd(d), ls = (byDay[k] || []).slice().sort(byStart), out = d.getMonth() !== mo, isSel = k === sel, isToday = k === todayK;
          return (
            <Pressable key={k} accessibilityRole="button" accessibilityState={{selected:isSel}} onPress={() => onSelect(k)} accessibilityLabel={fmtDM(d) + (ls.length ? ', ' + tr('cal.lessonsN', { n: ls.length }) : '')}
              style={[{ width: '14.2857%', minHeight: 54, alignItems: 'center', paddingTop: 5, gap: 4, backgroundColor: out ? t.soft : t.surface }, isSel ? { borderWidth: 2, borderColor: t.accent, borderRadius: 6 } : { borderTopWidth: 1, borderColor: t.line }]}>
              <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: isToday ? t.accent : 'transparent' }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: isToday ? t.accentInk : out ? t.muted : t.ink }}>{d.getDate()}</Text>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 3, paddingHorizontal: 2 }}>
                {ls.slice(0, 4).map((l) => <View key={l.id} style={{ width: 7, height: 7, borderRadius: 4, alignSelf:'center', ...marker(l) }} />)}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Schedule({ ctx, week }) {
  const t = useTheme();
  const { J, S, mode, cal, sel } = ctx;
  const k1 = ymd(week), k2 = ymd(addDays(week, 6));
  const unmarked = ctx.lessons().filter((l) => l.status === 'planned' && isPast(l)).sort(byStart);
  const pr = ctx.pending();
  const all = ctx.lessons();
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = ymd(addDays(week, i));
    days.push([d, all.filter((l) => l.date === d).sort(byStart)]);
  }
  const live = all.filter((l) => l.date >= k1 && l.date <= k2 && l.status !== 'cancelled');
  const wk = fmtDM(week) + ' – ' + fmtDM(addDays(week, 6));
  const toggle = (l, patch) => ctx.act(J.put('lessons', Object.assign({}, l, patch)));
  const lessonCard = (l) => (
    <Card key={l.id} onPress={() => ctx.push({ n: 'lesson', id: l.id })} style={l.status === 'cancelled' ? { opacity: 0.6 } : null}>
      <T bold>{l.time + '–' + endTime(l) + ' · ' + ctx.stuName(l.studentId)}</T>
      {l.topic ? <T>{l.topic}</T> : null}
      {l.status === 'cancelled' ? <T muted size={13}>{(l.movedTo ? tr('lesson.movedTo', { date: dayTime(l.movedTo, l.movedToTime) }) : tr('lesson.cancelled')) + (l.reason ? '. ' + l.reason : '')}</T> : (
        <View style={row}>
          <Chip title={l.status === 'done' ? '✓ ' + tr('lesson.taught') : tr('lesson.taughtQ')} on={l.status === 'done'} onPress={() => toggle(l, { status: l.status === 'done' ? 'planned' : 'done' })} />
          <Chip title={l.paid ? '✓ ' + tr('lesson.paid') : tr('lesson.paid') + '?'} on={!!l.paid} onPress={() => toggle(l, { paid: !l.paid })} />
          {l.room ? <T muted size={13}>{tr('m.board')}</T> : null}
        </View>
      )}
    </Card>
  );
  const showDay = (k) => { ctx.setWeek(startOfWeek(parseYmd(k))); ctx.setCal(monthStart(parseYmd(k))); ctx.setSel(k); };
  const modeSwitch = (
    <View style={row}>
      <Chip title={tr('sched.list')} on={mode !== 'cal'} onPress={() => ctx.setMode('list')} />
      <Chip title={tr('sched.cal')} on={mode === 'cal'} onPress={() => ctx.setMode('cal')} />
    </View>
  );
  const banners = (
    <>
      {pr.length ? <Card><T bold>{tr('req.banner', { n: pr.length })}</T><Btn small kind="primary" title={tr('req.review')} onPress={() => ctx.push({ n: 'requests' })} /></Card> : null}
      {unmarked.length ? <Card><T bold>{tr('unm.banner', { n: unmarked.length })}</T><T muted size={13}>{tr('unm.hint')}</T>
        <Btn small title={tr('unm.show')} onPress={() => showDay(unmarked[0].date)} /></Card> : null}
    </>
  );

  if (mode === 'cal') {
    const mk = ymd(cal).slice(0, 7), byDay = {};
    all.forEach((l) => { (byDay[l.date] = byDay[l.date] || []).push(l); });
    const inM = all.filter((l) => l.date.slice(0, 7) === mk && l.status !== 'cancelled');
    const selDate = parseYmd(sel), selLessons = (byDay[sel] || []).slice().sort(byStart);
    return (
      <Screen onRefresh={() => J.refresh()} refreshing={J.st.busy}>
        <Top ctx={ctx} title={tr('tab.schedule')} />
        <ErrBar ctx={ctx} />
        {banners}
        {modeSwitch}
        <View style={[row, { justifyContent: 'space-between' }]}>
          <Btn small title="←" onPress={() => ctx.setCal(new Date(cal.getFullYear(), cal.getMonth() - 1, 1))} />
          <View style={{ alignItems: 'center' }}><T bold>{I18N.fmt.month(cal) + ' ' + cal.getFullYear()}</T><T muted size={13}>{tr('m.cnt', { n: inM.length, done: inM.filter((l) => l.status === 'done').length })}</T></View>
          <Btn small title="→" onPress={() => ctx.setCal(new Date(cal.getFullYear(), cal.getMonth() + 1, 1))} />
        </View>
        <View style={row}><Btn small title={tr('common.today')} onPress={() => showDay(ymd(new Date()))} /><Btn small kind="primary" title={'+ ' + tr('lesson.new')} onPress={() => ctx.push({ n: 'lesson', id: '', date: sel })} /></View>
        <MonthGrid month={cal} sel={sel} byDay={byDay} onSelect={ctx.setSel} />
        <T bold muted style={{ marginTop: 6 }}>{dayTime(sel) + (sel === ymd(new Date()) ? ' · ' + tr('day.today') : '')}</T>
        {selLessons.length ? selLessons.map(lessonCard) : <T muted size={13}>{tr('m.noLessons')}</T>}
      </Screen>
    );
  }

  return (
    <Screen onRefresh={() => J.refresh()} refreshing={J.st.busy}>
      <Top ctx={ctx} title={tr('tab.schedule')} />
      <ErrBar ctx={ctx} />
      {banners}
      {modeSwitch}
      <View style={[row, { justifyContent: 'space-between' }]}>
        <Btn small title="←" onPress={() => ctx.setWeek(addDays(week, -7))} />
        <View style={{ alignItems: 'center' }}><T bold>{wk}</T><T muted size={13}>{tr('m.cnt', { n: live.length, done: live.filter((l) => l.status === 'done').length })}</T></View>
        <Btn small title="→" onPress={() => ctx.setWeek(addDays(week, 7))} />
      </View>
      <View style={row}><Btn small title={tr('common.today')} onPress={() => ctx.setWeek(startOfWeek(new Date()))} /><Btn small kind="primary" title={'+ ' + tr('lesson.new')} onPress={() => ctx.push({ n: 'lesson', id: '', date: ymd(new Date()) })} /></View>
      {days.map(([d, ls]) => (
        <View key={d} style={{ gap: 8 }}>
          <T bold muted style={{ marginTop: 6 }}>{dayTime(d) + (d === ymd(new Date()) ? ' · ' + tr('day.today') : '')}</T>
          {ls.length ? ls.map(lessonCard) : <T muted size={13}>{tr('m.noLessons')}</T>}
        </View>
      ))}
    </Screen>
  );
}

function DatePick({ label, value, onChange, allowEmpty }) {
  const days = nextDays(14);
  return (
    <View style={{ gap: 6 }}>
      <T muted size={13} bold>{label}</T>
      <View style={row}>{days.map((d) => <Chip key={d} title={dayChip(d)} on={d === value} onPress={() => onChange(d)} />)}{allowEmpty ? <Chip title={tr('file.noDue')} on={!value} onPress={() => onChange('')} /> : null}</View>
      <Field label={tr('m.dateFmt')} value={value} onChangeText={onChange} keyboardType="numbers-and-punctuation" maxLength={10} placeholder="2026-12-31" />
    </View>
  );
}
const okDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(parseYmd(v).getTime()) && ymd(parseYmd(v)) === v;

/* Форма могла быть открыта, пока запись менялась на компьютере или её сдал ученик. Сохраняем только поля, которые тронули здесь.
   Если то же поле изменили и там, первое нажатие предупреждает, второе сохраняет. values: поля формы, при первом вызове исходные. */
const FIELD_LABEL = { studentId: 'lesson.student', date: 'lesson.date', time: 'm.time', dur: 'lesson.dur', price: 'm.price', topic: 'm.topic', note: 'lesson.note', name: 'stu.name', title: 'stu.courseName',
  grade: 'stu.grade', contact: 'stu.contact', archived: 'stu.archive', text: 'hws.task', due: 'hws.due', status: 'lesson.status', comment: 'm.commentOpt', photos: 'photo.title' };
function useFormSaver(ctx, kind, record, values) {
  const form = useRef({ opened: record, initial: values, warned: false }).current;
  return {
    opened: form.opened,
    /* true: сохранено, false: показана ошибка */
    async save(now, setErr) {
      const current = ctx.S[kind][form.opened.id], r = applyForm(form.opened, form.initial, now, current);
      if (r.deleted && !form.warned) { form.warned = true; setErr(tr('form.deleted')); return false; }
      if (r.clash.length) { form.opened = current; setErr(tr('form.changed', { fields: r.clash.map((f) => tr(FIELD_LABEL[f] || f)).join(', ') })); return false; }
      return r.deleted || r.changed ? ctx.act(ctx.J.put(kind, r.record)) : true;
    },
  };
}

/* ---------- урок ---------- */
function LessonForm({ ctx, s }) {
  const { J, S } = ctx;
  const cur = s.id ? S.lessons[s.id] : null;
  const act = ctx.activeStudents();
  const [sid, setSid] = useState(cur ? cur.studentId : (s.studentId || (act[0] && act[0].id) || ''));
  const [date, setDate] = useState(cur ? cur.date : s.date || ymd(new Date()));
  const [time, setTime] = useState(cur ? cur.time : '16:00');
  const [dur, setDur, durN] = useNumber(cur ? cur.dur : (S.students[sid] && S.students[sid].dur) || 60);
  const [price, setPrice, priceN] = useNumber(cur ? cur.price : (S.students[sid] && S.students[sid].price) || '');
  const [topic, setTopic] = useState(cur ? cur.topic || '' : '');
  const [note, setNote] = useState(cur ? cur.note || '' : '');
  const [err, setErr] = useState('');
  const pickStudent = (id) => { setSid(id); const st = S.students[id]; if (!cur && st) { setDur(String(st.dur || 60)); setPrice(String(st.price || '')); } };
  const values = { studentId: sid, date: date, time: normTime(time), dur: durN || 60, price: priceN, topic: topic.trim(), note: note.trim() };
  const form = useFormSaver(ctx, 'lessons', cur, values);
  if (s.id && !form.opened) { return <Screen><Btn small title={tr('p.backArrow')} onPress={ctx.pop} /><T>{tr('m.lessonNone')}</T></Screen>; }
  async function save() {
    const tm = normTime(time);
    if (!sid) return setErr(tr('m.errStudent'));
    if (!okDate(date)) return setErr(tr('m.errDate'));
    if (!tm) return setErr(tr('m.errTime'));
    if (isNaN(durN) || isNaN(priceN)) return setErr(tr('err.number'));
    if (durN < 0 || priceN < 0) return setErr(tr('err.negative'));
    const ok = form.opened ? form.save(values, setErr) : ctx.act(J.put('lessons', Object.assign({ status: 'planned', paid: false, reason: '', movedTo: '', id: J.uid() }, values)));
    if (await ok) ctx.pop();
  }
  function remove() {
    Alert.alert(tr('m.delLesson'), tr('m.delLessonBody'), [{ text: tr('common.cancel'), style: 'cancel' },
      { text: tr('common.delete'), style: 'destructive', onPress: async () => { if (await ctx.act(J.del('lessons', cur.id))) ctx.pop(); } }]);
  }
  return (
    <Screen>
      <Btn small title={tr('p.backArrow')} onPress={ctx.pop} />
      <H1>{cur ? tr('lesson.title') : tr('lesson.new')}</H1>
      {act.length ? <Pick label={tr('lesson.student')} options={act.map((x) => [x.id, x.name])} value={sid} onChange={pickStudent} /> : <T muted>{tr('m.addStudentTab')}</T>}
      <DatePick label={tr('lesson.date')} value={date} onChange={setDate} />
      <Field label={tr('m.time')} value={time} onChangeText={setTime} keyboardType="numbers-and-punctuation" maxLength={5} />
      <View style={row}><View style={{ flex: 1 }}><Field label={tr('lesson.dur')} value={dur} onChangeText={setDur} keyboardType="numeric" /></View><View style={{ flex: 1 }}><Field label={tr('m.price')} value={price} onChangeText={setPrice} keyboardType="numeric" /></View></View>
      <Field label={tr('m.topic')} value={topic} onChangeText={setTopic} maxLength={300} />
      <Field label={tr('m.noteOwn')} value={note} onChangeText={setNote} maxLength={5000} multiline numberOfLines={3} />
      <Err>{err}</Err>
      <Btn kind="primary" title={tr('common.save')} onPress={save} />
      {cur ? (
        <View style={{ gap: 8, marginTop: 8 }}>
          {cur.status === 'planned' ? <Btn title={tr('lesson.move')} onPress={() => ctx.push({ n: 'move', id: cur.id })} /> : null}
          {cur.status === 'planned' ? <Btn title={tr('m.cancelLesson')} onPress={() => ctx.push({ n: 'move', id: cur.id, cancel: true })} /> : null}
          {cur.status === 'cancelled' ? <Btn title={tr('m.restoreLesson')} onPress={async () => { if (await ctx.act(J.put('lessons', Object.assign({}, cur, { status: 'planned', reason: '', movedTo: '' })))) ctx.pop(); }} /> : null}
          <Btn title={tr('m.hwForLesson')} onPress={() => ctx.push({ n: 'hw', id: '', pre: { studentId: cur.studentId, lessonId: cur.id, text: cur.topic ? tr('act.hwTopic', { topic: cur.topic }) + '\n' : '' } })} />
          <Btn title={cur.room ? tr('v.openBoard') : tr('m.startBoard')} onPress={() => ctx.push({ n: 'board', id: cur.id })} />
          <Btn kind="danger" title={tr('m.delLessonBtn')} onPress={remove} />
        </View>
      ) : null}
    </Screen>
  );
}

function MoveForm({ ctx, s }) {
  const { J, S } = ctx;
  const l = S.lessons[s.id];
  const [date, setDate] = useState(l ? l.date : '');
  const [time, setTime] = useState(l ? l.time : '');
  const [reason, setReason] = useState('');
  const [keep, setKeep] = useState(!!(l && l.paid));
  const [err, setErr] = useState('');
  const opened = useRef(l).current;
  if (!l) return <Screen><Btn small title={tr('p.backArrow')} onPress={ctx.pop} /><T>{tr('m.lessonNone')}</T></Screen>;
  async function save() {
    const tm = normTime(time), r = reason.trim();
    if (!r) return setErr(tr('mv.errReason'));
    if (['status', 'date', 'time', 'studentId'].some((f) => l[f] !== opened[f]) || !!l.paid !== !!opened.paid) return setErr(tr('form.lessonChanged'));
    if (s.cancel) {
      if (await ctx.act(J.put('lessons', Object.assign({}, l, { status: 'cancelled', paid: false, reason: r, movedTo: '' })))) { ctx.pop(); ctx.pop(); }
      return;
    }
    if (!okDate(date) || !tm) return setErr(tr('mv.errDateTime'));
    if (date === l.date && tm === l.time) return setErr(tr('mv.errSame'));
    const nl = Object.assign({}, l, { id: J.uid(), date: date, time: tm, status: 'planned', paid: keep, note: '', reason: '', movedTo: '', movedToTime: '', movedFrom: l.date, movedFromTime: l.time, room: undefined, board: false });
    delete nl.room;
    if (await ctx.act(J.putMany([['lessons', Object.assign({}, l, { status: 'cancelled', paid: false, reason: r, movedTo: date, movedToTime: tm })], ['lessons', nl]]))) { ctx.pop(); ctx.pop(); }
  }
  return (
    <Screen>
      <Btn small title={tr('p.backArrow')} onPress={ctx.pop} />
      <H1>{s.cancel ? tr('m.cancelTitle') : tr('p.moveTitle')}</H1>
      <T muted>{ctx.stuName(l.studentId) + ' · ' + dayTime(l.date, l.time)}</T>
      {s.cancel ? null : <><DatePick label={tr('mv.newDate')} value={date} onChange={setDate} /><Field label={tr('mv.newTime')} value={time} onChangeText={setTime} keyboardType="numbers-and-punctuation" maxLength={5} /></>}
      <Field label={tr('m.reasonSee')} value={reason} onChangeText={setReason} multiline numberOfLines={3} maxLength={500} />
      <View style={row}>{reasons().map((r) => <Chip key={r} title={r} onPress={() => setReason(reason.trim() ? reason.trim().replace(/[.\s]+$/, '') + '. ' + r : r)} />)}</View>
      {!s.cancel && l.paid ? <Check label={tr('mv.keepPaid')} value={keep} onChange={setKeep} /> : null}
      <Err>{err}</Err>
      <Btn kind="primary" title={s.cancel ? tr('m.cancelLesson') : tr('lesson.move')} onPress={save} />
    </Screen>
  );
}

function Requests({ ctx }) {
  const { J, S } = ctx;
  const list = ctx.pending();
  const [reply, setReply] = useState({});
  useEffect(() => { if (!list.length) ctx.pop(); }, [list.length]);
  async function answer(q, status) {
    const records = answerRequest(S.requests[q.id], S.lessons[q.lessonId], status, (reply[q.id] || '').trim(), J.uid());
    if (!records) return Alert.alert(tr('req.changed'), tr('req.changedHint'));
    await ctx.act(J.putMany(records));
  }
  return (
    <Screen>
      <Btn small title={tr('p.backArrow')} onPress={ctx.pop} />
      <H1>{tr('req.title')}</H1>
      {list.map((q) => { const l = S.lessons[q.lessonId]; return (
        <Card key={q.id}>
          <T bold>{ctx.stuName(q.studentId) + ' · ' + (q.by === 'parent' ? tr('req.parent') : tr('req.student'))}</T>
          <T muted>{tr('req.now', { when: dayTime(l.date, l.time) })}</T>
          <T bold>{tr('req.want', { when: dayTime(q.date, q.time) }).replace(/<\/?b>/g, '')}</T>
          <T muted>{tr('lesson.reason', { reason: q.reason })}</T>
          <Field label={tr('req.reply')} value={reply[q.id] || ''} onChangeText={(v) => setReply(Object.assign({}, reply, { [q.id]: v }))} maxLength={300} />
          <View style={row}><Btn small kind="primary" title={tr('lesson.move')} onPress={() => answer(q, 'accepted')} /><Btn small title={tr('req.decline')} onPress={() => answer(q, 'declined')} /></View>
        </Card>); })}
    </Screen>
  );
}

/* ---------- ученики и курсы ---------- */
function Students({ ctx }) {
  const t = useTheme();
  const { S, J } = ctx;
  const debt = (id) => ctx.lessons().filter((l) => l.studentId === id && l.status === 'done' && !l.paid).reduce((a, l) => a + num(l.price), 0);
  const paidN = (id) => ctx.lessons().filter((l) => l.studentId === id && l.paid && l.status !== 'cancelled').length;
  return (
    <Screen onRefresh={() => J.refresh()} refreshing={J.st.busy}>
      <Top ctx={ctx} title={tr('tab.students')} />
      <ErrBar ctx={ctx} />
      <Btn kind="primary" title={tr('m.newStudentBtn')} onPress={() => ctx.push({ n: 'student', id: '' })} />
      {ctx.students().map((s) => (
        <Card key={s.id} onPress={() => ctx.push({ n: 'student', id: s.id })} style={s.archived ? { opacity: 0.6 } : null}>
          <T bold>{s.name + (s.archived ? ' (' + tr('stu.archive').toLowerCase() + ')' : '')}</T>
          <T muted size={13}>{[s.grade, s.price ? tr('m.perLesson', { price: money(s.price) }) : ''].filter(Boolean).join(' · ')}</T>
          {paidN(s.id) > 0 ? <T muted size={13}>{tr('stu.paidN') + ': ' + paidN(s.id)}</T> : null}
          {debt(s.id) > 0 ? <T bold color={t.red}>{tr('stu.debt') + ': ' + money(debt(s.id))}</T> : null}
        </Card>
      ))}
      {!ctx.students().length ? <T muted>{tr('m.noStudents')}</T> : null}
    </Screen>
  );
}

function StudentForm({ ctx, s }) {
  const { J, S } = ctx;
  const cur = s.id ? S.students[s.id] : null;
  const [f, setF] = useState({ name: cur ? cur.name : '', title: cur ? cur.title || '' : '', grade: cur ? cur.grade || '' : '', contact: cur ? cur.contact || '' : '', note: cur ? cur.note || '' : '', archived: !!(cur && cur.archived) });
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF(Object.assign({}, f, { [k]: v }));
  const [price, setPrice, priceN] = useNumber(cur ? cur.price || '' : '');
  const [dur, setDur, durN] = useNumber(cur ? cur.dur || 60 : 60);
  const values = { name: f.name.trim(), title: f.title.trim(), grade: f.grade.trim(), price: priceN, dur: durN || 60, contact: f.contact.trim(), note: f.note.trim(), archived: f.archived };
  const form = useFormSaver(ctx, 'students', cur, values);
  async function save() {
    if (!f.name.trim()) return setErr(tr('err.name'));
    if (isNaN(durN) || isNaN(priceN)) return setErr(tr('err.number'));
    if (durN < 0 || priceN < 0) return setErr(tr('err.negative'));
    const ok = form.opened ? form.save(values, setErr) : ctx.act(J.put('students', Object.assign({ id: J.uid() }, values)));
    if (await ok) ctx.pop();
  }
  function remove() {
    const used = ctx.lessons().some((l) => l.studentId === cur.id) || Object.values(S.homework).some((h) => h.studentId === cur.id);
    if (used) { set('archived')(true); return Alert.alert(tr('m.usedT'), tr('m.usedB')); }
    Alert.alert(tr('m.delStudent'), '', [{ text: tr('common.cancel'), style: 'cancel' }, { text: tr('common.delete'), style: 'destructive', onPress: async () => {
      const reqs = Object.values(S.requests).filter((q) => q.studentId === cur.id);
      for (const q of reqs) await ctx.act(J.del('requests', q.id));
      if (await ctx.act(J.del('students', cur.id))) ctx.pop();
    } }]);
  }
  return (
    <Screen>
      <Btn small title={tr('p.backArrow')} onPress={ctx.pop} />
      <H1>{cur ? tr('lesson.student') : tr('stu.new')}</H1>
      <Field label={tr('stu.name')} value={f.name} onChangeText={set('name')} maxLength={200} />
      <Field label={tr('stu.courseName')} value={f.title} onChangeText={set('title')} placeholder={tr('stu.courseNamePh')} maxLength={100} />
      <Field label={tr('stu.grade')} value={f.grade} onChangeText={set('grade')} maxLength={200} />
      <View style={row}><View style={{ flex: 1 }}><Field label={tr('m.lessonPrice')} value={price} onChangeText={setPrice} keyboardType="numeric" /></View><View style={{ flex: 1 }}><Field label={tr('lesson.dur')} value={dur} onChangeText={setDur} keyboardType="numeric" /></View></View>
      <Field label={tr('stu.contact')} value={f.contact} onChangeText={set('contact')} maxLength={500} />
      <Field label={tr('lesson.note')} value={f.note} onChangeText={set('note')} maxLength={5000} multiline numberOfLines={3} />
      {cur ? <Check label={tr('m.archivedChk')} value={f.archived} onChange={set('archived')} /> : null}
      <Err>{err}</Err>
      <Btn kind="primary" title={tr('common.save')} onPress={save} />
      {cur ? <View style={{ gap: 8, marginTop: 8 }}>
        <Btn title={tr('stu.course')} onPress={() => ctx.push({ n: 'course', id: cur.id })} />
        <Btn kind="danger" title={tr('common.delete')} onPress={remove} />
      </View> : null}
    </Screen>
  );
}

function CourseScreen({ ctx, s }) {
  const { J, S, api, acct } = ctx;
  const st = S.students[s.id];
  const [message,setMessage]=useState('');
  const [members, setMembers] = useState(null);
  const [merr, setMerr] = useState('');
  const ready = st && st.sc && st.pc && st.vk;
  useEffect(() => { if (st && !ready) ctx.act(J.put('students', Object.assign({}, st, { sc: st.sc || newCode(), pc: st.pc || newCode(), vk: st.vk || newKey() }))); }, []);
  const loadMembers = useCallback(async () => {
    try { await J.refreshStrict(); setMembers(await api.members(s.id)); setMerr(''); } catch (e) { if (e.code !== 'expired') setMerr(e.message); }
  }, [J, api, s.id]);
  useEffect(() => { loadMembers(); }, []);
  if (!st) return <Screen><Btn small title={tr('p.backArrow')} onPress={ctx.pop} /><T>{tr('m.studentNone')}</T></Screen>;
  const send = (what, code) => Share.share({ message: tr('m.sendCode', { what: what, course: st.title || st.name, code: showCode(code) }) });
  function renew(w) {
    Alert.alert(tr('m.replaceCode'), tr('m.replaceCodeB'), [{ text: tr('common.cancel'), style: 'cancel' },
      { text: tr('m.replace'), onPress: () => ctx.act(J.put('students', Object.assign({}, st, { [w]: newCode() }))) }]);
  }
  function reset(m) {
    Alert.alert(tr('m.resetQ'), m.name, [{ text: tr('common.cancel'), style: 'cancel' }, { text: tr('m.reset'), onPress: async () => {
      try { const pw = await api.resetMember(s.id, m.id); Alert.alert(tr('m.tmpPw'), pw + '\n\n' + tr('tmp.limits')); } catch (e) { if (e.code !== 'expired') Alert.alert(tr('m.fail'), e.message); }
    } }]);
  }
  function remove(m) {
    Alert.alert(tr('act.removeAsk'), m.name, [{ text: tr('common.cancel'), style: 'cancel' }, { text: tr('m.removeBtn'), style: 'destructive', onPress: async () => { try { await api.removeMember(s.id, m.id); loadMembers(); } catch (e) { if (e.code !== 'expired') Alert.alert(tr('m.fail'), e.message); } } }]);
  }
  return (
    <Screen>
      <Btn small title={tr('p.backArrow')} onPress={ctx.pop} />
      <H1>{tr('m.course')}</H1>
      <T muted>{st.title || st.name}</T>
      <T>{tr('m.codesIntro')}</T>
      {ready ? (<>
        <Card><T muted size={13} bold>{tr('crs.studentCode')}</T><T bold size={22}>{showCode(st.sc)}</T><View style={row}><Btn small title={tr('m.send')} onPress={() => send(tr('crs.studentCode'), st.sc)} /><Btn small kind="danger" title={tr('crs.newCode')} onPress={() => renew('sc')} /></View></Card>
        <Card><T muted size={13} bold>{tr('crs.parentCode')}</T><T bold size={22}>{showCode(st.pc)}</T><View style={row}><Btn small title={tr('m.send')} onPress={() => send(tr('m.parentCodeShort'), st.pc)} /><Btn small kind="danger" title={tr('crs.newCode')} onPress={() => renew('pc')} /></View></Card>
      </>) : <ActivityIndicator />}
      <Field label={tr('modern.messages')} value={message} maxLength={2000} onChangeText={setMessage} multiline />
      <Btn title={tr('m.send')} disabled={!message.trim()} onPress={async()=>{
        if(await ctx.act(J.put('messages',{id:J.uid(),studentId:s.id,text:message.trim(),created:Date.now()})))setMessage('');
      }}/>
      {Object.values(S.messages).filter(x=>x.studentId===s.id).slice(-10).map(x=><T key={x.id}>{x.text}</T>)}
      <H3>{tr('crs.members')}</H3>
      <Err>{merr}</Err>
      {members === null && !merr ? <ActivityIndicator /> : null}
      {members && !members.length ? <T muted>{tr('crs.nobody')}</T> : null}
      {(members || []).map((m) => (
        <Card key={m.id}>{m.avatar ? <Avatar src={m.avatar} size={48} /> : null}<T bold>{m.name + ' · ' + (m.as === 'parent' ? tr('req.parent') : tr('req.student'))}</T><T muted size={13}>{tr('crs.login', { login: m.login })}</T>
          <ProfileLines profile={m.profile} />
          <View style={row}><Btn small title={tr('crs.resetPwd')} onPress={() => reset(m)} /><Btn small kind="danger" title={tr('m.removeBtn')} onPress={() => remove(m)} /></View></Card>
      ))}
      <Check label={tr('m.showPay')} value={!!st.showPay} onChange={(v) => ctx.act(J.put('students', Object.assign({}, st, { showPay: v })))} />
      {st.vk ? <Btn title={tr('m.sendLink')} onPress={() => Share.share({ message: acct.server + '/s/' + st.vk })} /> : null}
    </Screen>
  );
}

/* ---------- оплата ---------- */
function Money({ ctx }) {
  const { J } = ctx;
  const groups = {};
  ctx.lessons().filter((l) => l.status === 'done' && !l.paid).sort(byStart).forEach((l) => { (groups[l.studentId] = groups[l.studentId] || []).push(l); });
  const ids = Object.keys(groups);
  const total = ids.reduce((a, id) => a + groups[id].reduce((x, l) => x + num(l.price), 0), 0);
  const payAll = (id) => ctx.act(J.putMany(groups[id].map((l) => ['lessons', Object.assign({}, l, { paid: true })])));
  const withCredit = ctx.students().filter((s) => num(s.credit) > 0);
  const applyCredit = (s) => {
    const p = payPlan(s, ctx.lessons(), 0);
    if (!p.lessons.length) return Alert.alert(tr('act.notEnough'));
    const items = p.lessons.map((l) => ['lessons', Object.assign({}, l, { paid: true })]);
    items.push(['students', Object.assign({}, s, { credit: p.rest })]);
    return ctx.act(J.putMany(items), tr('act.applied', { n: p.lessons.length }));
  };
  const resetCredit = (s) => Alert.alert(tr('act.resetAsk'), s.name + ': ' + money(s.credit), [{ text: tr('common.cancel'), style: 'cancel' },
    { text: tr('pay.reset'), style: 'destructive', onPress: () => ctx.act(J.put('students', Object.assign({}, s, { credit: 0 }))) }]);
  const remind = (id) => Share.share({ message: tr('act.remindHello') + '\n' + groups[id].map((l) => fmtShort(l.date) + ' — ' + money(l.price)).join('\n') + '\n' + tr('act.remindTotal', { sum: money(groups[id].reduce((x, l) => x + num(l.price), 0)) }) });
  return (
    <Screen onRefresh={() => J.refresh()} refreshing={J.st.busy}>
      <Top ctx={ctx} title={tr('tab.money')} />
      <ErrBar ctx={ctx} />
      <Card><T muted size={13}>{tr('m.totalUnpaid')}</T><T bold size={26}>{money(total)}</T></Card>
      <Btn kind="primary" title={tr('pay.add')} onPress={() => ctx.push({ n: 'pay', studentId: '' })} />
      {ids.map((id) => { const sum = groups[id].reduce((x, l) => x + num(l.price), 0); return (
        <Card key={id}>
          <T bold>{ctx.stuName(id) + ' · ' + money(sum)}</T>
          <T muted size={13}>{groups[id].map((l) => fmtShort(l.date)).join(', ')}</T>
          <View style={row}><Btn small kind="primary" title={tr('lesson.paid')} onPress={() => payAll(id)} /><Btn small title={tr('pay.add')} onPress={() => ctx.push({ n: 'pay', studentId: id })} /><Btn small title={tr('m.remindBtn')} onPress={() => remind(id)} /></View>
        </Card>); })}
      {!ids.length ? <T muted>{tr('money.allPaid')}</T> : null}
      {withCredit.length ? <H3>{tr('money.credit')}</H3> : null}
      {withCredit.map((s) => { const p = payPlan(s, ctx.lessons(), 0); return (
        <Card key={s.id}>
          <T bold>{s.name + ' · ' + money(s.credit)}</T>
          <T muted size={13}>{p.lessons.length ? tr('money.covers', { n: p.lessons.length }) : tr('money.noneToApply')}</T>
          <View style={row}>
            {p.lessons.length ? <Btn small kind="primary" title={tr('pay.apply')} onPress={() => applyCredit(s)} /> : null}
            <Btn small title={tr('pay.add')} onPress={() => ctx.push({ n: 'pay', studentId: s.id })} />
            <Btn small title={tr('pay.reset')} onPress={() => resetCredit(s)} />
          </View>
        </Card>); })}
    </Screen>
  );
}

/* ---------- внести оплату: сумма, а приложение само считает, сколько уроков она закрывает ---------- */
function PayForm({ ctx, s }) {
  const { J, S } = ctx;
  const act = ctx.activeStudents();
  const [sid, setSid] = useState(s.studentId || (act.length === 1 ? act[0].id : ''));
  const [amt, setAmt] = useState('');
  const [err, setErr] = useState('');
  const st = S.students[sid];
  const a = parseAmount(amt);
  const plan = st ? payPlan(st, ctx.lessons(), a) : null;
  async function save() {
    if (!st) return setErr(tr('err.pickStudent'));
    if (!(a > 0)) return setErr(tr('err.amount'));
    const p = payPlan(st, ctx.lessons(), a);
    const items = p.lessons.map((l) => ['lessons', Object.assign({}, l, { paid: true })]);
    items.push(['students', Object.assign({}, st, { credit: p.rest })]);
    if (await ctx.act(J.putMany(items), tr('pay.toast', { sum: money(a), n: p.lessons.length }) + (p.rest > 0 ? tr('pay.toastRest', { sum: money(p.rest) }) : ''))) ctx.pop();
  }
  return (
    <Screen>
      <Btn small title={tr('p.backArrow')} onPress={ctx.pop} />
      <H1>{tr('pay.add')}</H1>
      {act.length ? <Pick label={tr('lesson.student')} options={act.map((x) => [x.id, x.name])} value={sid} onChange={setSid} /> : <T muted>{tr('m.addStudentTab')}</T>}
      <Field label={tr('m.amountPaid')} value={amt} onChangeText={setAmt} keyboardType="numeric" placeholder={tr('pay.amountPh')} />
      <Card>
        {st && num(st.credit) > 0 ? <T muted>{tr('pay.prevCredit', { sum: money(st.credit) }).replace(/<\/?b>/g, '')}</T> : null}
        <T>{plan ? tr('pay.prevWill', { n: plan.lessons.length }).replace(/<\/?b>/g, '') + (plan.lessons.length ? ' (' + plan.lessons.map((l) => fmtShort(l.date)).join(', ') + ')' : '') : tr('err.pickStudent')}</T>
        {plan ? <T muted>{tr('pay.prevRest', { sum: money(plan.rest) }).replace(/<\/?b>/g, '')}</T> : null}
        {plan && plan.left > 0 ? <T muted>{tr('pay.prevShort', { sum: money(plan.short) })}</T> : null}
        {plan && plan.left === 0 && plan.rest > 0 ? <T muted>{tr('pay.prevNone')}</T> : null}
      </Card>
      <Err>{err}</Err>
      <Btn kind="primary" title={tr('pay.submit')} onPress={save} />
    </Screen>
  );
}

/* ---------- домашка ---------- */
function Homework({ ctx }) {
  const { J, S } = ctx;
  const all = Object.values(S.homework);
  const today = ymd(new Date());
  const byDue = (a, b) => (a.due || '9999').localeCompare(b.due || '9999');
  const sub = all.filter((h) => h.status === 'submitted').sort((a, b) => (a.sub || 0) - (b.sub || 0)), ret = all.filter((h) => h.status === 'returned').sort(byDue);
  const given = all.filter((h) => h.status === 'given').sort(byDue);
  const done = all.filter((h) => h.status === 'checked').sort((a, b) => (b.created || 0) - (a.created || 0)).slice(0, 10);
  const setSt = (h, status) => ctx.act(J.put('homework', Object.assign({}, h, { status: status })));
  const card = (h) => (
    <Card key={h.id} onPress={() => ctx.push({ n: 'hw', id: h.id })}>
      <T bold>{ctx.stuName(h.studentId) + (h.due ? ' · ' + tr('hw.by', { date: fmtShort(h.due) }) : '') + ((h.status === 'given' || h.status === 'returned') && h.due && h.due < today ? ' · ' + tr('hw.late') : '')}</T>
      <T numberOfLines={3}>{h.text}</T>
      {h.comment ? <T muted size={13} numberOfLines={2}>{tr('hw.comment', { text: h.comment })}</T> : null}
      <View style={row}>
        {h.status === 'submitted' ? <Btn small kind="primary" title={tr('hw.checkBoard')} onPress={() => ctx.push({ n: 'hwboard', id: h.id })} /> : null}
        {h.status === 'submitted' ? <Btn small title={tr('hw.accept')} onPress={() => setSt(h, 'checked')} /> : null}
        {h.status === 'submitted' ? <Btn small title={tr('hw.return')} onPress={() => setSt(h, 'returned')} /> : null}
        {h.status === 'given' || h.status === 'returned' ? <Btn small title={tr('lesson.board')} onPress={() => ctx.push({ n: 'hwboard', id: h.id })} /> : null}
        {h.status === 'given' || h.status === 'returned' ? <Btn small title={tr('hw.submitted')} onPress={() => setSt(h, 'submitted')} /> : null}
        {h.status === 'checked' && h.room ? <Btn small title={tr('lesson.board')} onPress={() => ctx.push({ n: 'hwboard', id: h.id })} /> : null}
      </View>
    </Card>
  );
  const Sec = ({ title, list }) => (list.length ? <View style={{ gap: 8 }}><H3>{title}</H3>{list.map(card)}</View> : null);
  return (
    <Screen onRefresh={() => J.refresh()} refreshing={J.st.busy}>
      <Top ctx={ctx} title={tr('tab.homework')} />
      <ErrBar ctx={ctx} />
      <Btn kind="primary" title={tr('m.newHw')} onPress={() => ctx.push({ n: 'hw', id: '' })} />
      <Sec title={tr('hw.secSubmitted')} list={sub} />
      <Sec title={tr('hw.secReturned')} list={ret} />
      <Sec title={tr('hws.given')} list={given} />
      <Sec title={tr('hw.secChecked')} list={done} />
      {!all.length ? <T muted>{tr('m.noHw')}</T> : null}
    </Screen>
  );
}

function HwForm({ ctx, s }) {
  const { J, S } = ctx;
  const cur = s.id ? S.homework[s.id] : null;
  const [items,setItems]=useState(()=>(cur?.photos||[]).map(id=>({id})));
  const [saving,setSaving]=useState(false);
  const act = ctx.activeStudents();
  const pre = s.pre || {};
  const [sid, setSid] = useState(cur ? cur.studentId : pre.studentId || (act[0] && act[0].id) || '');
  const [text, setText] = useState(cur ? cur.text : pre.text || '');
  const [due, setDue] = useState(cur ? cur.due || '' : '');
  const [status, setStatus] = useState(cur ? cur.status : 'given');
  const [comment, setComment] = useState(cur ? cur.comment || '' : '');
  const [err, setErr] = useState('');
  const read = (photos) => ({ photos: photos, studentId: sid, text: text.trim(), due: due, status: status, comment: comment.trim() });
  const form = useFormSaver(ctx, 'homework', cur, read((cur && cur.photos) || []));
  async function save() {
    if (!sid) return setErr(tr('err.pickStudent'));
    if (!text.trim()) return setErr(tr('err.writeTask'));
    if (due && !okDate(due)) return setErr(tr('m.errDue'));
    if(saving)return;
    setSaving(true);
    try{
      const values=read(await uploadPhotos(items,ctx.acct));
      const ok=form.opened?form.save(values,setErr):ctx.act(J.put('homework',Object.assign({lessonId:pre.lessonId||'',id:J.uid(),created:Date.now()},values)));
      if (await ok) ctx.pop();
    }catch(e){setErr(e.message||tr('photo.failed'));}
    finally{setSaving(false);}
  }
  function remove() { Alert.alert(tr('m.delHw'), '', [{ text: tr('common.cancel'), style: 'cancel' }, { text: tr('common.delete'), style: 'destructive', onPress: async () => { if (await ctx.act(J.del('homework', cur.id))) ctx.pop(); } }]); }
  return (
    <Screen>
      <Btn small title={tr('p.backArrow')} onPress={ctx.pop} />
      <H1>{cur ? tr('file.hw') : tr('hws.titleNew')}</H1>
      <Pick label={tr('lesson.student')} options={act.map((x) => [x.id, x.name])} value={sid} onChange={setSid} />
      <Field label={tr('hws.task')} value={text} onChangeText={setText} multiline numberOfLines={6} maxLength={5000} placeholder={tr('hws.taskPh')} />
      <View style={row}>{[tr('hws.insTasks'), tr('hws.insTopic'), tr('hws.insBook'), tr('hws.insVariant')].map((x) => <Chip key={x} title={x.trim()} onPress={() => setText((text && !/\n$/.test(text) ? text + '\n' : text) + x)} />)}</View>
      <HomeworkPhotos items={items} setItems={setItems} acct={ctx.acct} saving={saving} setErr={setErr}/>
      <DatePick label={tr('hws.due')} value={due} onChange={setDue} allowEmpty />
      {cur ? <Pick label={tr('lesson.status')} options={[['given', tr('hws.given')], ['submitted', tr('hw.submitted')], ['returned', tr('hw.secReturned')], ['checked', tr('hw.secChecked')]]} value={status} onChange={setStatus} /> : null}
      {cur ? <Field label={tr('m.commentOpt')} value={comment} onChangeText={setComment} multiline numberOfLines={3} maxLength={1000} placeholder={tr('hws.commentPh')} /> : null}
      <Err>{err}</Err>
      <Btn kind="primary" disabled={saving} title={tr(saving?'photo.busy':'common.save')} onPress={save} />
      {cur ? <Btn title={tr('hws.boardWork')} onPress={() => ctx.push({ n: 'hwboard', id: cur.id })} /> : null}
      <Btn title={tr('m.shareHw')} onPress={() => Share.share({ message: tr('file.hw') + (S.students[sid] ? ' — ' + S.students[sid].name : '') + (due ? ' (' + tr('hw.by', { date: fmtShort(due) }) + ')' : '') + ':\n' + text.trim() })} />
      {cur ? <Btn kind="danger" title={tr('common.delete')} onPress={remove} /> : null}
    </Screen>
  );
}

/* ---------- доска ---------- */
function TeacherBoard({ ctx, s }) {
  const { J, S, api, acct } = ctx;
  const l = S.lessons[s.id];
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!l || (l.room && l.room.url === acct.server)) return;
    (async () => {
      try { const r = await api.createRoom(); await J.put('lessons', Object.assign({}, l, { room: { id: r.id, tk: r.tk, sk: r.sk, url: acct.server }, board: true })); }
      catch (e) { if (e.code !== 'expired') setErr(e.message); }
    })();
  }, []);
  if (!l) return <Screen><Btn small title={tr('p.backArrow')} onPress={ctx.pop} /><T>{tr('m.lessonNone')}</T></Screen>;
  if (!l.room) return <Screen><Btn small title={tr('p.backArrow')} onPress={ctx.pop} /><Err>{err}</Err>{err ? null : <ActivityIndicator />}</Screen>;
  return <Board server={acct.server} lesson={{ room: { id: l.room.id, sk: l.room.tk } }} title={ctx.stuName(l.studentId) + ' · ' + dayTime(l.date, l.time)} onBack={ctx.pop} />;
}

function TeacherHwBoard({ ctx, s }) {
  const { J, S, api, acct } = ctx;
  const h = S.homework[s.id];
  const [room, setRoom] = useState(h && h.room && h.room.tk ? h.room : null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!h) return;
    (async () => {
      try { const r = await api.teacherHwBoard(h.id); setRoom(r); if (!(h.room && h.room.id === r.id)) J.refresh(); }
      catch (e) { if (e.code !== 'expired') setErr(e.message); }
    })();
  }, []);
  if (!h) return <Screen><Btn small title={tr('p.backArrow')} onPress={ctx.pop} /><T>{tr('srv.hwNone')}</T></Screen>;
  if (!room) return <Screen><Btn small title={tr('p.backArrow')} onPress={ctx.pop} /><Err>{err}</Err>{err ? null : <ActivityIndicator />}</Screen>;
  const setSt = async (status) => { if (await ctx.act(J.put('homework', Object.assign({}, S.homework[h.id] || h, { status: status })))) ctx.pop(); };
  const actions = h.status === 'checked' ? null : [{ title: tr('hw.return'), onPress: () => setSt('returned') }, { title: tr('hw.accept'), kind: 'primary', onPress: () => setSt('checked') }];
  return <Board server={acct.server} lesson={{ room: { id: room.id, sk: room.tk } }} title={ctx.stuName(h.studentId) + ' · ' + tr('hwb.suffix')} onBack={ctx.pop} actions={actions} />;
}

/* ---------- настройки ---------- */
function Settings({ ctx, onLogout, onPassword, onProfile }) {
  const { acct } = ctx;
  return (
    <Screen>
      <Btn small title={tr('p.backArrow')} onPress={ctx.pop} />
      <H1>{tr('hdr.settings')}</H1>
      <Card><T bold>{acct.name}</T><T muted>{tr('p.roleTeacher') + ' · ' + tr('crs.login', { login: acct.login })}</T><T muted size={13}>{acct.server}</T></Card>
      <Rejected ctx={ctx} />
      {Object.keys(ctx.S.sync.conflicts).map(key=>{
        const preview=x=>x?JSON.stringify(x,(k,v)=>['room','vk','sc','pc','u'].includes(k)?undefined:v,2):tr('modern.deleted');
        return <Card key={key}><T bold>{tr('modern.conflicts')+' · '+key}</T>
          <T>{preview(ctx.J.current(key))}</T><Btn title={tr('modern.local')} onPress={()=>ctx.act(ctx.J.resolve(key,true))}/>
          <T>{preview(ctx.S.sync.base[key].value)}</T><Btn title={tr('modern.remote')} onPress={()=>ctx.act(ctx.J.resolve(key,false))}/>
        </Card>;
      })}
      <ThemePick />
      <LangPick />
      <AccountTools api={ctx.api} teacher onLogout={onLogout}/>
      <NotifyPick teacher />
      <FeedbackCard />
      <Btn title={tr('set.syncNow')} onPress={() => ctx.act(ctx.J.refreshStrict(), tr('act.synced'))} />
      <Btn title={tr('prof.title')} onPress={() => { ctx.pop(); onProfile(); }} />
      <Btn title={tr('set.changePwd')} onPress={() => { ctx.pop(); onPassword(); }} />
      <Btn kind="danger" title={tr('set.logout')} onPress={onLogout} />
    </Screen>
  );
}
