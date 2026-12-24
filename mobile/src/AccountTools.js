import React,{useEffect,useState} from 'react';
import {Alert,AppState,View} from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import {applyInboxPrefs} from './notify';
import {Card,Btn,T,Field,Check,Err,H1,row} from './ui';
import I18N from './i18n';
const t=k=>I18N.t('modern.'+k);
const time=d=>new Date(d).toLocaleString(I18N.current());

export function AccountTools({api,teacher,onLogout}){
  const [page,setPage]=useState(''),[data,setData]=useState(null),[err,error]=useState('');
  const [password,pw]=useState(''),[code,otp]=useState(''),[secret,key]=useState(''),[codes,backup]=useState([]);
  const [search,q]=useState(''),[offset,skip]=useState(0),[prefs,settings]=useState(null);
  const [count,badge]=useState(0);
  useEffect(()=>{
    let ok=true;
    async function check(){
      if(AppState.currentState!=='active')return;
      try{const j=await api.call('GET','/api/inbox');if(ok)badge(j.unread)}catch(e){if(ok)error(e.message)}
    }
    check();const timer=setInterval(check,60000);
    return ()=>{ok=false;clearInterval(timer)};
  },[api]);
  async function run(fn){error('');try{await fn()}catch(e){error(e.message)}}
  async function open(id,n=0){
    setPage(id);skip(n);setData(null);pw('');otp('');key('');backup([]);
    if(!id)return;
    await run(async()=>{
      const x=await api.call('GET',id==='sessions'?'/auth/sessions':id==='inbox'?'/api/inbox':'/api/audit?q='+encodeURIComponent(search)+'&offset='+n);
      if(x.prefs){settings(x.prefs);badge(x.unread);await applyInboxPrefs(x.prefs)}
      setData(x);
    });
  }
  async function inbox(body){await api.call('POST','/api/inbox',body);await open('inbox')}
  const factor=()=>run(async()=>{
    const action=secret?'confirm':data.enabled?'disable':'start';
    const r=await api.call('POST','/auth/factor',{action,password,code});
    pw('');otp('');
    if(r.secret)key(r.secret);
    else if(r.codes){key('');backup(r.codes)}
    else await open('sessions');
  });
  async function push(){
    const projectId=Constants.easConfig?.projectId||Constants.expoConfig?.extra?.eas?.projectId;
    if(!projectId || !(await Notifications.requestPermissionsAsync()).granted)throw Error(I18N.t('np.denied'));
    const token=await Notifications.getExpoPushTokenAsync({projectId});
    await inbox({push:token.data});
    Alert.alert(t('push'),I18N.t('status.saved'));
  }
  if(!page)return <View style={row}>
    {['sessions','inbox',...(teacher?['history']:[])].map(k=><Btn key={k} small title={t(k)+(k==='inbox'&&count?' · '+count:'')} onPress={()=>open(k)}/>)}
  </View>;
  return <View style={{gap:12}}>
    <Btn title={t('back')} small onPress={()=>open('')}/><H1>{t(page)}</H1><Err>{err}</Err>
    {page==='sessions'&&data?<Card>
      {data.sessions.map(s=><View key={s.id}><T>{time(s.created)+' – '+time(s.expires)}</T>
        {s.current?<T bold>{t('current')}</T>:<Btn title={t('end')} onPress={()=>run(async()=>{await api.call('DELETE','/auth/sessions/'+s.id);await open(page)})}/>}</View>)}
      <Btn kind="danger" title={t('all')} onPress={()=>run(async()=>{await api.call('DELETE','/auth/sessions/all');await onLogout()})}/>
      {codes.length?<><T bold>{t('codes')}</T><T>{codes.join('\n')}</T></>:data.available?<>
        {secret?<><T>{t('secret')}</T><T bold>{secret}</T></>:<Field label={I18N.t('p.password')} secureTextEntry value={password} onChangeText={pw}/>}
        {(secret||data.enabled)?<Field label={t('otp')} value={code} onChangeText={otp}/>:null}
        <Btn title={secret?I18N.t('common.save'):t(data.enabled?'disable':'start')} onPress={factor}/>
      </>:<T muted>{t('unconfigured')}</T>}
    </Card>:null}
    {page==='history'?<>
      <Field label={t('search')} value={search} onChangeText={q}/><Btn title={t('search')} onPress={()=>open(page)}/>
      {offset>0?<Btn title={t('back')} onPress={()=>open(page,offset-25)}/>:null}
    </>:null}
    {page==='inbox'&&data&&prefs?<Card>
      {['lessons','payments','homework','messages','requests','system','updates'].map(k=>
        <Check key={k} value={!prefs.disabled.includes(k)} label={t(k)} onChange={on=>settings({...prefs,disabled:on?prefs.disabled.filter(x=>x!==k):[...prefs.disabled,k]})}/>)}
      <Check label={t('quiet')} value={prefs.quiet} onChange={quiet=>settings({...prefs,quiet})}/>
      {['zone','from','to','lead'].map(k=><Field key={k} label={t(k)} value={String(prefs[k])} onChangeText={v=>settings({...prefs,[k]:v})}/>)}
      <Btn title={I18N.t('common.save')} onPress={()=>run(()=>inbox({prefs:{...prefs,from:+prefs.from,to:+prefs.to,lead:+prefs.lead}}))}/>
      <Btn title={t('push')} onPress={()=>run(push)}/>
      <Btn title={t('read')+' · '+data.unread} onPress={()=>run(()=>inbox({read:'all'}))}/>
    </Card>:null}
    {data?.items?.length===0?<T muted>{t('empty')}</T>:null}
    {data?.items?.map(x=><Card key={x.id} onPress={page==='inbox'?()=>run(()=>inbox({read:x.id})):undefined}>
      <T bold>{[t(x.type),x.label].filter(Boolean).join(' · ')}</T><T muted>{time(x.time)}</T>
      {x.before||x.after?<T>{JSON.stringify(x.before)+' → '+JSON.stringify(x.after)}</T>:null}
    </Card>)}
    {data?.more?<Btn title={t('next')} onPress={()=>open(page,offset+25)}/>:null}
  </View>;
}
