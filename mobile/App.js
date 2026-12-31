import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AppState, BackHandler, View, ActivityIndicator, Alert } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { courseCache } from './src/persistence';
import { createApi } from './src/api';
import { loadAcct, saveAcct, lastServer, loadTheme, loadLang } from './src/store';
import { applyTheme, useTheme } from './src/ui';
import I18N, { applyLang } from './src/i18n';
import { setI18N } from './src/tr';
setI18N(I18N);
const tr = (k, p) => I18N.t(k, p);
import TeacherApp from './src/teacher';
import { ProfileScreen } from './src/Profile';
import { Welcome, Auth, Home, Course, RequestMove, Password, Board } from './src/screens';
import { dayTime } from './src/util';
import { applyInboxPrefs, initNotifications, syncNotifications, clearNotifications } from './src/notify';

export default function App() {
  const theme=useTheme();
  const [ready, setReady] = useState(false);
  const [acct, setAcctState] = useState(null);
  const acctRef = useRef(null);
  const [stack, setStack] = useState([{ n: 'welcome' }]);
  const [courses, setCourses] = useState([]);
  const [snapshotAt, setSnapshotAt] = useState(0);
  const requestId = useRef(0);
  const lastFetch = useRef(0);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const forgetCourses = useCallback(() => {
    requestId.current++;
    lastFetch.current=0;
    setSnapshotAt(0); setCourses([]); setLoaded(false); setRefreshing(false); setError('');
    return courseCache.clear().catch(()=>Alert.alert(tr('status.error')));
  }, []);
  const [srv, setSrv] = useState('');
  const [, forceLang] = useReducer((x) => x + 1, 0);
  useEffect(() => I18N.onChange(forceLang), []); // смена языка перерисовывает весь экран, не сбрасывая навигацию

  const setAcct = useCallback(async (a) => {
    acctRef.current = a;
    setAcctState(a);
    try { await saveAcct(a); }
    catch { Alert.alert(tr('status.error')); }
  }, []);
  const expired = useCallback(() => {
    clearNotifications();setAcct(null); forgetCourses(); setStack([{ n: 'welcome' }]);
    setTimeout(() => Alert.alert(tr('m.expired'), tr('m.expiredB')), 100);
  }, [setAcct,forgetCourses]);
  const api = useMemo(() => createApi({ getAcct: () => acctRef.current, onExpired: expired }), [expired]);

  useEffect(() => { (async () => {
    applyTheme(await loadTheme());
    applyLang(await loadLang());
    const a = await loadAcct(); setSrv(await lastServer());
    if (a) {
      if(a.role!=='teacher'){
        try{
          const saved=await courseCache.load(a);
          if(saved){lastFetch.current=saved.time;setCourses(saved.courses);setSnapshotAt(saved.time);setLoaded(true)}
        }catch{setError(tr('act.readFail'))}
      }
      acctRef.current = a; setAcctState(a); setStack([{ n: 'home' }]);
    }
    setReady(true);
  })(); }, []);

  const load = useCallback(async (manual) => {
    if (!acctRef.current || acctRef.current.role === 'teacher') return;
    if (manual) setRefreshing(true);
    const owner=acctRef.current, seq=++requestId.current;
    const current=()=>owner===acctRef.current && requestId.current===seq;
    try {
      const data=await api.courses();
      if(!current())return;
      lastFetch.current=Date.now();
      setCourses(data);setSnapshotAt(0);setLoaded(true);setError('');
      try{await courseCache.save(owner,data,lastFetch.current)}
      catch{if(current())setError(tr('status.error'))}
    }catch(e){
      if(current() && e.code!=='expired'){
        if(e.code==='forbidden'){
          await forgetCourses();
          if(acctRef.current===owner)setStack([{n:'home'}]);
        }else if(lastFetch.current){
          setSnapshotAt(lastFetch.current);
        }
        if(acctRef.current===owner)setError(e.message);
      }
    }finally{if(current())setRefreshing(false)}
  }, [api,forgetCourses]);

  useEffect(() => { if (acct && acct.role !== 'teacher') load(false); }, [acct, load]);
  useEffect(() => { initNotifications(); }, []);
  useEffect(()=>{
    if(!snapshotAt)return;
    const timeout=setTimeout(()=>{forgetCourses();setStack([{n:'home'}]);setError(tr('net.noConn'))},
      Math.max(0, snapshotAt + 86400000 - Date.now()));
    return ()=>clearTimeout(timeout);
  },[snapshotAt,forgetCourses]);
  useEffect(()=>{
    if(!acct)return;
    let active=true;
    async function prefs(){
      if(AppState.currentState!=='active')return;
      try{
        let j=await api.call('GET','/api/inbox');
        if(!active)return;
        if(!j.prefs.configured)j=await api.call('POST','/api/inbox',{initZone:Intl.DateTimeFormat().resolvedOptions().timeZone});
        if(active)await applyInboxPrefs(j.prefs);
      }catch(e){if(active&&e.code!=='expired')setError(e.message)}
    }
    prefs();
    const sub=AppState.addEventListener('change',s=>{if(s==='active')prefs()});
    return ()=>{active=false;sub.remove()};
  },[acct,api]);
  useEffect(() => { if (acct && acct.role !== 'teacher' && loaded) syncNotifications({ role: acct.role, courses: courses }); }, [acct, loaded, courses]);
  useEffect(() => {
    if(!acct || acct.role==='teacher')return;
    let disconnected=false;
    const unsub=NetInfo.addEventListener(net=>{
      if(disconnected && net.isConnected && AppState.currentState==='active')load(false);
      disconnected=net.isConnected===false;
      if(disconnected && lastFetch.current)setSnapshotAt(lastFetch.current);
    });
    const iv = setInterval(() => { if (AppState.currentState === 'active') load(false); }, 60000);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') load(false); });
    return () => { clearInterval(iv); unsub(); sub.remove(); };
  }, [load,acct]);

  const push = (s) => setStack((st) => st.concat([s]));
  const pop = useCallback(() => setStack((st) => (st.length > 1 ? st.slice(0, -1) : st)), []);
  const reset = (s) => setStack([s]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { if (stack.length > 1) { pop(); return true; } return false; });
    return () => sub.remove();
  }, [stack.length, pop]);

  async function logout() {
    const owner=acctRef.current;
    const remote=api.logout(owner);
    await setAcct(null);reset({n:'welcome'});
    await Promise.all([clearNotifications(),forgetCourses(),remote]);
  }

  if (!ready) return <View style={{ flex: 1, justifyContent: 'center',backgroundColor:'#000000' }}><ActivityIndicator color="#ffffff" /></View>;
  const s = stack[stack.length - 1];
  const course = (cid) => courses.find((c) => c.cid === cid);

  if (s.n === 'welcome') return <Welcome onRole={(r) => push({ n: 'auth', role: r })} />;
  if (s.n === 'auth') return <Auth role={s.role} api={api} initialServer={srv} onBack={pop} onDone={async ({ temporary, ...a }) => { await setAcct(a); setLoaded(false); setStack(temporary ? [{ n: 'home' }, { n: 'password', notice: tr('p.tempLogin') }] : [{ n: 'home' }]); }} />;
  if (!acct) return <Welcome onRole={(r) => push({ n: 'auth', role: r })} />;
  if (s.n === 'password') return <Password api={api} onBack={pop} notice={s.notice} />;
  if (s.n === 'profile') return <ProfileScreen api={api} onBack={pop} onSaved={(name) => (name === acct.name ? undefined : setAcct({ ...acct, name }))} />;
  if (s.n === 'home' && acct.role === 'teacher') return <TeacherApp acct={acct} api={api} onLogout={logout} onPassword={() => push({ n: 'password' })} onProfile={() => push({ n: 'profile' })} />;
  if (s.n === 'home') return <Home snapshotAt={snapshotAt} acct={acct} courses={courses} loaded={loaded} refreshing={refreshing} error={error} api={api}
    onRefresh={() => load(true)} onOpen={(cid) => push({ n: 'course', cid })} onPassword={() => push({ n: 'password' })} onProfile={() => push({ n: 'profile' })} onLogout={logout}
    onJoined={async (c) => { await load(false); push({ n: 'course', cid: c.cid }); }} />;
  const c = course(s.cid);
  if (!c) { if (loaded) setTimeout(() => reset({ n: 'home' }), 0); return <View style={{ flex: 1, justifyContent: 'center', backgroundColor:theme.bg }}><ActivityIndicator color={theme.ink} /></View>; }
  if (s.n === 'board') return <Board server={acct.server} lesson={s.lesson} title={(c.title || tr('file.title')) + ' · ' + dayTime(s.lesson.date, s.lesson.time)} onBack={pop} />;
  if (s.n === 'hwboard') {
    const h = c.homework.find((x) => x.id === s.hw.id) || s.hw;
    const canSubmit = c.as === 'student' && (h.status === 'given' || h.status === 'returned');
    const submit = () => Alert.alert(tr('m.submitQ'), tr('m.submitB'), [
      { text: tr('common.cancel'), style: 'cancel' },
      { text: tr('m.submitBtn'), onPress: async () => { try { await api.setHw(c.cid, h.id, 'submitted'); await load(false); pop(); } catch (e) { if (e.code !== 'expired') Alert.alert(tr('m.fail'), e.message); } } },
    ]);
    return <Board server={acct.server} lesson={{ room: s.room }} title={tr('p.hwBoardTitle', { text: (h.text || '').split('\n')[0].slice(0, 40) })} onBack={pop} actions={canSubmit ? [{ title: tr('m.submitBtn'), kind: 'primary', onPress: submit }] : null} />;
  }
  if (s.n === 'request') return <RequestMove c={c} lesson={s.lesson} api={api} onBack={pop} onSent={async () => { await load(false); pop(); }} />;
  return <Course snapshotAt={snapshotAt} c={c} api={api} refreshing={refreshing} onRefresh={() => load(true)} onBack={pop}
    onBoard={(l) => push({ n: 'board', cid: c.cid, lesson: l })} onHwBoard={(h, r) => push({ n: 'hwboard', cid: c.cid, hw: h, room: r })} onRequest={(l) => push({ n: 'request', cid: c.cid, lesson: l })}
    onChanged={() => load(false)} onLeft={async () => { reset({ n: 'home' }); await forgetCourses();await load(false); }} />;
}
