import React, { useEffect, useState } from 'react';
import { View, Pressable, Alert, ActivityIndicator, Linking } from 'react-native';
import Constants from 'expo-constants';
import { newKey, newPkce } from './rand';
import { googleCode } from './api';
import { WebView } from 'react-native-webview';
import { Screen, T, H1, H3, Card, Btn, Field, Chip, Err, row, useTheme, ThemePick } from './ui';
import { dayTime, fmtDM, parseYmd, fmtShort, endTime, byStart, lessonEnd, upcoming, normTime, nextDays, dayChip } from './util';
import { SERVER } from './config';
import {AccountTools} from './AccountTools';
import { ProfileLines, hasProfile, Avatar } from './Profile';
import { NotifyPick } from './NotifyPick';
import { FeedbackCard } from './Feedback';
import { LangPick } from './LangPick';
import I18N from './i18n';
const tr = (k, p) => I18N.t(k, p);
/* в Expo Go нет схемы tutorly://, браузер не сможет вернуть код */
const EXPO_GO = Constants.executionEnvironment === 'storeClient';

export function Welcome({ onRole }) {
  const t = useTheme();
  const Role = ({ id, title, text }) => (
    <Card onPress={() => onRole(id)}><T bold size={19}>{title}</T><T muted>{text}</T></Card>
  );
  return (
    <Screen>
      <H1>Tutorly</H1>
      <T muted size={14}>{tr('p.tagline')}</T>
      <T muted>{tr('p.who')}</T>
      <Role id="student" title={tr('p.iStudent')} text={tr('m.sRole.student')} />
      <Role id="parent" title={tr('p.iParent')} text={tr('m.sRole.parent')} />
      <Role id="teacher" title={tr('p.iTeacher')} text={tr('m.sRole.teacher')} />
      <ThemePick />
      <LangPick />
    </Screen>
  );
}

export function Auth({ role, api, initialServer, onDone, onBack }) {
  const [mode, setMode] = useState('login');
  const [server, setServer] = useState(SERVER || initialServer || '');
  const [name, setName] = useState('');
  const [login, setLogin] = useState('');
  const [pass, setPass] = useState('');
  const [invite, setInvite] = useState('');
  const [code,setCode]=useState('');
  const [needInvite, setNeedInvite] = useState(false);
  const [google, setGoogle] = useState(false);
  const [gwait, setGwait] = useState(false);
  const [err, setErr] = useState('');
  const gRef = React.useRef(0);
  useEffect(() => () => { gRef.current = 0; }, []);
  useEffect(() => {
    /* код регистрации учителя показываем, только если сервер его требует; кнопку Google, только если он включён */
    if (!server) return;
    fetch(server.replace(/\/+$/, '') + '/auth/info').then((r) => r.json()).then((j) => { setNeedInvite(role === 'teacher' && !!j.teacherInvite); setGoogle(!!j.googleCode && !EXPO_GO); }).catch(() => {});
  }, [role, server]);
  /* вход через Google: страница открывается в браузере телефона и возвращает одноразовый код ссылкой tutorly:// */
  async function goGoogle() {
    if (gwait) return;
    setErr('');
    let base;
    try { base = api.normServer(server); } catch (e) { return setErr(e.message); }
    const token = Date.now(); gRef.current = token; setGwait(true);
    let sub, timer;
    try {
      const { verifier, challenge } = await newPkce(), st = newKey();
      const back = new Promise((resolve) => { sub = Linking.addEventListener('url', ({ url }) => { const c = googleCode(url, st); if (c) resolve(c); }); });
      const late = new Promise((resolve) => { timer = setTimeout(() => resolve(''), 300000); });
      await Linking.openURL(base + '/auth/google?app=1&state=' + st + '&challenge=' + challenge + '&lang=' + I18N.current());
      const code = await Promise.race([back, late]);
      if (gRef.current !== token) return;
      if (!code) throw Object.assign(new Error(tr('p.googleTimeout')), { code: 'timeout' });
      const a = await api.googleToken(base, code, verifier);
      if (gRef.current === token) await onDone(a, a.fresh);
    } catch (e) {
      if (gRef.current === token) setErr(e.code && e.message ? e.message : tr('p.errSignIn'));
    } finally {
      if (sub) sub.remove();
      clearTimeout(timer);
      if (gRef.current === token) { gRef.current = 0; setGwait(false); }
    }
  }
  const [busy, setBusy] = useState(false);
  const reg = mode === 'register';
  async function go() {
    if (busy) return;
    setErr('');
    if (!login.trim() || !pass) return setErr(tr('p.errCreds'));
    if (reg && !name.trim()) return setErr(tr('p.errName'));
    setBusy(true);
    try {
      const a = reg ? await api.register(server, { role: role, name: name, login: login, password: pass, invite: invite }) : await api.login(server, login, pass,code);
      await onDone(a, reg);
    } catch (e) { setErr(e.message || tr('p.errSignIn')); } finally { setBusy(false); }
  }
  return (
    <Screen>
      <Btn small title={tr('p.backArrow')} onPress={onBack} />
      <H1>{role === 'parent' ? tr('p.loginTitle.parent') : role === 'teacher' ? tr('p.loginTitle.teacher') : tr('p.loginTitle.student')}</H1>
      <View style={row}>
        <Chip title={tr('p.signIn')} on={!reg} onPress={() => setMode('login')} />
        <Chip title={tr('p.signUp')} on={reg} onPress={() => setMode('register')} />
      </View>
      {SERVER ? null : <Field label={tr('p.server')} value={server} onChangeText={setServer} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://board.example.com" />}
      {reg ? <Field label={role === 'parent' ? tr('p.nameParent') : tr('p.nameOther')} value={name} onChangeText={setName} maxLength={60} /> : null}
      <Field label={tr('p.login')} value={login} onChangeText={setLogin} autoCapitalize="none" autoCorrect={false} maxLength={32} />
      {reg && role === 'teacher' && needInvite ? <Field label={tr('p.invite')} value={invite} onChangeText={setInvite} autoCapitalize="none" autoCorrect={false} /> : null}
      <Field label={tr('p.password')} value={pass} onChangeText={setPass} secureTextEntry autoCapitalize="none" maxLength={128} />
      {!reg?<Field label={tr('modern.otp')} value={code} onChangeText={setCode} autoCapitalize="none" maxLength={24} autoComplete="one-time-code"/>:null}
      <Err>{err}</Err>
      <Btn kind="primary" title={busy ? tr('p.wait') : reg ? tr('p.signUp') : tr('p.signIn')} onPress={go} disabled={busy} />
      {reg ? <T muted size={13}>{tr('m.regHint')}</T> : null}
      {google ? (
        <View style={{ gap: 10, marginTop: 6 }}>
          <T muted size={13} style={{ textAlign: 'center' }}>{tr('p.or')}</T>
          {gwait ? <T muted>{tr('p.googleWait')}</T> : null}
          {gwait ? <Btn title={tr('common.cancel')} onPress={() => { gRef.current = 0; setGwait(false); }} /> : <Btn title={tr('p.google')} onPress={goGoogle} />}
        </View>
      ) : null}
    </Screen>
  );
}

function Snapshot({at}){
  if(!at)return null;
  return <T muted>{tr('net.noConn')+' · '+new Date(at).toLocaleString(I18N.current())+tr('set.syncOk')}</T>;
}

export function Home({ snapshotAt, acct, courses, loaded, refreshing, onRefresh, onOpen, api, onJoined, onLogout, onPassword, onProfile, error }) {
  const [showJoin, setShowJoin] = useState(false);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const joinForm = showJoin || (loaded && !courses.length);
  async function join() {
    if (busy) return;
    if (!code.trim()) return setErr(tr('p.errCode'));
    setBusy(true); setErr('');
    try { const c = await api.join(code); setCode(''); setShowJoin(false); await onJoined(c); } catch (e) { if (e.code !== 'expired') setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing}>
      <View style={[row, { justifyContent: 'space-between' }]}>
        <View><T bold>{acct.name}</T><T muted size={13}>{acct.role === 'parent' ? tr('p.roleParent') : tr('lesson.student')}</T></View>
        <View style={row}><Btn small title={tr('prof.title')} onPress={onProfile} /><Btn small title={tr('p.password')} onPress={onPassword} /><Btn small title={tr('p.logout')} onPress={onLogout} /></View>
      </View>
      <H1>{tr('p.myCourses')}</H1>
      <Snapshot at={snapshotAt}/>
      {snapshotAt ? null : joinForm ? (
        <Card>
          <Field label={acct.role === 'parent' ? tr('p.parentCode') : tr('p.courseCode')} value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} maxLength={20} placeholder="K7M2-Q9XA-4B" />
          <Err>{err}</Err>
          <Btn kind="primary" title={tr('p.joinSubmit')} onPress={join} disabled={busy} />
          {showJoin ? <Btn title={tr('common.cancel')} onPress={() => { setShowJoin(false); setErr(''); }} /> : null}
        </Card>
      ) : <Btn title={tr('p.join')} onPress={() => setShowJoin(true)} />}
      <Err>{snapshotAt && (error===tr('net.noConn') || error===tr('net.noServer'))?'':error}</Err>
      {!loaded && !error ? <ActivityIndicator /> : null}
      {courses.map((c) => <CourseCard key={c.cid} c={c} onPress={() => onOpen(c.cid)} />)}
      {loaded && !courses.length ? <T muted>{tr('p.noCourses')}</T> : null}
      <AccountTools api={api} onLogout={onLogout}/><NotifyPick />
      <ThemePick />
      <LangPick />
      <FeedbackCard />
    </Screen>
  );
}

function CourseCard({ c, onPress }) {
  const t = useTheme();
  const up = upcoming(c)[0], open = c.homework.filter((h) => h.status === 'given' || h.status === 'returned').length;
  return (
    <Card onPress={onPress} style={{ padding: 0, overflow: 'hidden', gap: 0 }}>
      <View style={{ backgroundColor: t.soft, borderBottomWidth: 1, borderBottomColor: t.line, padding: 14, minHeight: 84, justifyContent: 'flex-end' }}>
        <T bold size={19}>{c.title || tr('file.title')}</T>
        <T muted size={13}>{c.as === 'parent' ? tr('p.child', { name: c.student.name }) : c.teacher.name || tr('p.roleTeacher')}</T>
      </View>
      <View style={{ padding: 12, gap: 2 }}>
        <T>{up ? tr('p.nextLesson', { when: dayTime(up.date, up.time) }).replace(/<\/?b>/g, '') : tr('p.noLessonsShort')}</T>
        <T muted size={13}>{open ? tr('p.hwDue', { n: open }) : tr('p.hwNone')}</T>
      </View>
    </Card>
  );
}

const REQ_TXT = () => ({ pending: tr('p.reqPending'), accepted: tr('p.reqAccepted'), declined: tr('p.reqDeclined') });
export function Course({ snapshotAt, c, refreshing, onRefresh, onBack, onBoard, onHwBoard, onRequest, api, onChanged, onLeft }) {
  const t = useTheme();
  const pendingFor = (lid) => (c.requests || []).some((q) => q.lessonId === lid && q.status === 'pending');
  const from = new Date(Date.now() - 30 * 86400000); const fromStr = from.toISOString().slice(0, 10);
  const up = upcoming(c);
  const moved = c.lessons.filter((l) => l.status === 'cancelled' && l.date >= fromStr).sort(byStart).reverse();
  const past = c.lessons.filter((l) => l.status === 'done').sort(byStart).reverse().slice(0, 5);
  const boards = snapshotAt ? [] : c.lessons.filter((l) => l.room && (l.status === 'done' || lessonEnd(l) < new Date())).sort(byStart).reverse();
  const open = c.homework.filter((h) => h.status !== 'checked').sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.created - b.created);
  const done = c.homework.filter((h) => h.status === 'checked').sort((a, b) => b.created - a.created).slice(0, 3);
  const canMark = !snapshotAt && c.as === 'student';
  const [busyId, setBusyId] = useState('');
  async function mark(h) {
    setBusyId(h.id);
    try { await api.setHw(c.cid, h.id, h.status === 'submitted' ? 'given' : 'submitted'); await onChanged(); } catch (e) { if (e.code !== 'expired') Alert.alert(tr('m.fail'), e.message); } finally { setBusyId(''); }
  }
  async function openHw(h) {
    setBusyId(h.id);
    try { const r = await api.hwBoard(c.cid, h.id); onHwBoard(h, r); } catch (e) { if (e.code !== 'expired') Alert.alert(tr('m.fail'), e.message); } finally { setBusyId(''); }
  }
  const today = new Date().toISOString().slice(0, 10);
  function leave() {
    Alert.alert(tr('m.leaveQ'), tr('m.leaveB'), [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('m.leaveBtn'), style: 'destructive', onPress: async () => { try { await api.leave(c.cid); await onLeft(); } catch (e) { if (e.code !== 'expired') Alert.alert(tr('m.fail'), e.message); } } },
    ]);
  }
  const Sec = ({ title, items }) => (items.length ? <View style={{ gap: 8 }}><H3>{title}</H3>{items}</View> : null);
  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing}>
      <Btn small title={tr('p.myCoursesBack')} onPress={onBack} />
      <Snapshot at={snapshotAt}/>
      <View style={{ backgroundColor: t.soft, borderWidth: 1, borderColor: t.line, borderRadius: 10, padding: 18 }}>
        <T bold size={24}>{c.title || tr('file.title')}</T>
        <T muted>{(c.as === 'parent' ? tr('p.child', { name: c.student.name }) : c.student.name) + ' · ' + tr('p.teacherName', { name: c.teacher.name })}</T>
      </View>
      {c.as === 'parent' ? <T muted size={13}>{tr('p.parentNote')}</T> : null}
      <Sec title={tr('prof.teacher')} items={hasProfile(c.teacher.profile) || c.teacher.avatar ? [<Card key="teacher">{c.teacher.avatar ? <Avatar src={c.teacher.avatar} /> : null}<ProfileLines profile={c.teacher.profile} /></Card>] : []} />
      <Sec title={tr('modern.messages')} items={(c.messages||[]).map(x=><Card key={x.id}><T>{x.text}</T></Card>)}/>
      <H3>{tr('file.upcoming')}</H3>
      {up.length ? up.map((l) => (
        <Card key={l.id}>
          <T bold>{dayTime(l.date)}</T>
          <T>{l.time + '–' + endTime(l) + (l.topic ? ' · ' + l.topic : '')}</T>
          {l.movedFrom ? <T muted size={13}>{tr('lesson.movedFrom', { date: dayTime(l.movedFrom, l.movedFromTime) })}</T> : null}
          {l.paid !== undefined ? <T color={l.paid ? t.ok : t.red} bold size={13}>{l.paid ? tr('lesson.paid') : tr('lesson.unpaid')}</T> : null}
          <View style={row}>
            {!snapshotAt && l.room ? <Btn small title={tr('m.openBoard')} onPress={() => onBoard(l)} /> : null}
            {pendingFor(l.id) ? <T muted size={13}>{tr('p.reqSent')}</T> : <Btn small disabled={!!snapshotAt} title={tr('p.askMove')} onPress={() => onRequest(l)} />}
          </View>
        </Card>
      )) : <T muted>{tr('file.noLessons')}</T>}
      <Sec title={tr('file.moved')} items={moved.map((l) => (
        <Card key={l.id}>
          <T bold>{dayTime(l.date, l.time)}</T>
          <T>{l.movedTo ? tr('lesson.movedTo', { date: dayTime(l.movedTo, l.movedToTime) }) : tr('file.cancelledLesson')}</T>
          {l.reason ? <T color={t.red}>{tr('lesson.reason', { reason: l.reason })}</T> : null}
        </Card>
      ))} />
      <Sec title={tr('p.yourReqs')} items={(c.requests || []).slice(0, 5).map((q) => (
        <Card key={q.id}>
          <T bold>{tr('p.wanted', { when: dayTime(q.date, q.time) })}</T>
          <T muted>{tr('lesson.reason', { reason: q.reason })}</T>
          <T color={q.status === 'declined' ? t.red : t.ink}>{(q.gone ? tr('p.reqGone') : REQ_TXT()[q.status] || '') + (q.reply ? ': ' + q.reply : '')}</T>
        </Card>
      ))} />
      <H3>{tr('file.hw')}</H3>
      {open.length ? open.map((h) => (
        <Card key={h.id}>
          <T muted size={13}>{(h.due ? tr('v.dueLbl') + fmtDM(parseYmd(h.due)) : tr('file.noDue')) + (h.status === 'submitted' ? ' · ' + tr('p.handedIn') : h.status === 'returned' ? ' · ' + tr('v.needsWork') : h.due && h.due < today ? ' · ' + tr('v.overdue') : '')}</T>
          <T>{h.text}</T>
          {h.comment ? <T color={t.red}>{tr('p.tutorComment', { text: h.comment })}</T> : null}
          {canMark ? <View style={row}>
            <Btn small kind={h.status === 'submitted' ? undefined : 'primary'} disabled={busyId === h.id} title={h.status === 'submitted' ? tr('v.openWork') : tr('v.solve')} onPress={() => openHw(h)} />
            <Btn small disabled={busyId === h.id} title={h.status === 'submitted' ? tr('v.unsubmit') : h.status === 'returned' ? tr('v.resubmit') : tr('v.submit')} onPress={() => mark(h)} />
          </View> : null}
        </Card>
      )) : <T muted>{tr('file.noHw')}</T>}
      <Sec title={tr('hw.secChecked')} items={done.map((h) => (
        <Card key={h.id}>
          <T>{h.text}</T>
          {h.comment ? <T muted>{tr('p.tutorComment', { text: h.comment })}</T> : null}
          {canMark ? <Btn small disabled={busyId === h.id} title={tr('v.viewCheck')} onPress={() => openHw(h)} /> : null}
        </Card>
      ))} />
      <Sec title={tr('file.recent')} items={past.map((l) => (
        <Card key={l.id}><T bold>{fmtShort(l.date) + ' · ' + (l.topic || tr('lesson.title'))}</T></Card>
      ))} />
      <Sec title={tr('p.pastBoards')} items={boards.map((l) => (
        <Card key={'b' + l.id}><T bold>{fmtShort(l.date) + ' · ' + (l.topic || tr('lesson.title'))}</T><Btn small title={tr('m.openBoard')} onPress={() => onBoard(l)} /></Card>
      ))} />
      <View style={{ marginTop: 16 }}><Btn small disabled={!!snapshotAt} kind="danger" title={tr('p.leave')} onPress={leave} /></View>
    </Screen>
  );
}

export function RequestMove({ c, lesson, api, onBack, onSent }) {
  const [date, setDate] = useState(lesson.date);
  const [time, setTime] = useState(lesson.time);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const days = nextDays(14);
  async function send() {
    if (busy) return;
    const tm = normTime(time);
    if (!tm) return setErr(tr('m.errTime2'));
    if (!reason.trim()) return setErr(tr('srv.wantReason'));
    setBusy(true); setErr('');
    try { await api.requestMove(c.cid, { lessonId: lesson.id, date: date, time: tm, reason: reason.trim() }); await onSent(); } catch (e) { if (e.code !== 'expired') setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Screen>
      <Btn small title={tr('p.backArrow')} onPress={onBack} />
      <H1>{tr('p.moveTitle')}</H1>
      <T muted>{tr('p.moveSub', { when: dayTime(lesson.date, lesson.time) })}</T>
      <T muted size={13} bold>{tr('m.wantDay')}</T>
      <View style={row}>{days.map((d) => <Chip key={d} title={dayChip(d)} on={d === date} onPress={() => setDate(d)} />)}</View>
      <Field label={tr('p.wantTime')} value={time} onChangeText={setTime} keyboardType="numbers-and-punctuation" maxLength={5} placeholder="17:30" />
      <Field label={tr('p.reason')} value={reason} onChangeText={setReason} multiline numberOfLines={3} maxLength={300} placeholder={tr('p.reasonPh')} />
      <Err>{err}</Err>
      <Btn kind="primary" title={busy ? tr('m.sending') : tr('p.sendReq')} onPress={send} disabled={busy} />
    </Screen>
  );
}

export function Password({ api, onBack, notice }) {
  const [o, setO] = useState(''); const [n, setN] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function go() {
    if (busy) return;
    setBusy(true); setErr('');
    try { await api.changePassword(o, n); Alert.alert(tr('common.done'), tr('m.pwdChangedDot')); onBack(); } catch (e) { if (e.code !== 'expired') setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Screen>
      <Btn small title={tr('p.backArrow')} onPress={onBack} />
      <H1>{tr('p.pwdTitle')}</H1>
      {notice ? <T bold>{notice}</T> : null}
      <Field label={tr('p.oldPw')} value={o} onChangeText={setO} secureTextEntry autoCapitalize="none" />
      <Field label={tr('p.newPw')} value={n} onChangeText={setN} secureTextEntry autoCapitalize="none" />
      <Err>{err}</Err>
      <Btn kind="primary" title={tr('set.changePwd')} onPress={go} disabled={busy} />
    </Screen>
  );
}

export function Board({ server, lesson, title, onBack, actions }) {
  const t = useTheme();
  const origin = new URL(server).origin;
  const uri = server + '/r/' + encodeURIComponent(lesson.room.id) + '?k=' + encodeURIComponent(lesson.room.sk) + '&lang=' + I18N.current() + '&scheme=' + (t.dark?'dark':'light');
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ paddingTop: 44, paddingHorizontal: 12, paddingBottom: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Btn small title={tr('p.backArrow')} onPress={onBack} />
        <T bold style={{ flex: 1 }} numberOfLines={1}>{title}</T>
        {(actions || []).map((a) => <Btn key={a.title} small kind={a.kind} title={a.title} onPress={a.onPress} />)}
      </View>
      <WebView source={{ uri: uri }} style={{ flex: 1, backgroundColor:t.bg }} containerStyle={{backgroundColor:t.bg}} bounces={false} overScrollMode="never" setSupportMultipleWindows={false}
        originWhitelist={[origin]} allowFileAccess={false} allowUniversalAccessFromFileURLs={false}
        mixedContentMode="never" javaScriptCanOpenWindowsAutomatically={false} thirdPartyCookiesEnabled={false} incognito
        onShouldStartLoadWithRequest={(r) => r.url===uri || r.url==='about:blank'}
        startInLoadingState renderLoading={() => <ActivityIndicator style={{ position: 'absolute', top: 80, alignSelf: 'center' }} />} />
    </View>
  );
}
