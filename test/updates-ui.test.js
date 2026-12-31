'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),Module=require('node:module'),os=require('node:os'),crypto=require('node:crypto');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const release=require('../server/release');
/* The real sign-in portal and the updates window on a small stub DOM. */
function app(account,status){
  const listeners={},calls=[],nodes={};
  class Node{
    constructor(tag=''){Object.assign(this,{tag,children:[],textContent:'',innerHTML:'',hidden:false,dataset:{},style:{},scrollTop:0,open:false})}
    append(...c){this.children.push(...c)} appendChild(c){this.children.push(c)} replaceChildren(...c){this.children=c} add(c){this.children.push(c)}
    setAttribute(){} addEventListener(){} contains(){return false} querySelectorAll(){return []} querySelector(){return null}
    showModal(){this.open=true} close(){this.open=false}
    all(){return [this,...this.children.flatMap(c=>c.all?c.all():[])]}
  }
  const body=new Node('body');
  const document={body,createElement:t=>new Node(t),getElementById:id=>nodes[id]??=new Node(id),querySelector:()=>new Node(),querySelectorAll:()=>[],
    addEventListener:(k,fn)=>{(listeners[k]??=[]).push(fn)}};
  const t=k=>k,I18N={t,th:t,tn:t,has:()=>true,current:()=>'ru',LANGS:[],fmt:{}};
  const window={addEventListener(){},toast(){},APP_CONFIG:{server:'https://example.invalid'},AppBridge:{getAcct:()=>account,isLocal:()=>false,hasOwner:()=>false,hasLocalData:()=>false,lastServer:()=>''},
    api:{onAvailable(){},update:async(...a)=>{calls.push(a.slice(0,1)[0]);return {...status}}}};
  const context=vm.createContext({window,document,I18N,Option:class extends Node{},URL,URLSearchParams,Intl,console,navigator:{onLine:true},localStorage:{getItem:()=>null},
    fetch:async()=>({ok:true,status:200,json:async()=>({courses:[]})}),setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,clearInterval(){}});
  vm.runInContext(read('renderer/portal.js'),context);
  context.Portal=window.Portal;
  vm.runInContext(read('renderer/center.js'),context);
  const click=center=>listeners.click.forEach(fn=>fn({target:{closest:s=>s==='[data-center]'?{dataset:{center}}:null}}));
  return {window,calls,click,html:()=>nodes.portal.innerHTML,dialog:()=>body.children.find(n=>n.tag==='dialog')};
}
const settle=()=>new Promise(r=>setTimeout(r,20));
const status={current:'0.1.0',latest:'',status:'idle',busy:false,prefs:{channel:'stable',autoCheck:true,autoDownload:true,onExit:false}};
for(const role of ['student','parent'])test('updates: '+role+' has the button, it opens the window and starts a check',async()=>{
  const a=app({role,token:'t',id:'x',name:'N',login:'n',server:'https://example.invalid'},status);
  a.window.Portal.route();await settle();
  assert.equal(a.html().split('data-center="updates"').length-1,1);
  a.click('updates');await settle();
  assert.ok(a.dialog().open);
  assert.deepEqual(a.calls,['status']);
  const button=a.dialog().all().find(n=>n.tag==='button'&&n.textContent==='modern.check');
  await button.onclick();await settle();
  assert.deepEqual(a.calls,['status','check','status']);
});
test('updates: available before signing in, the teacher keeps the button in settings with and without an account',()=>{
  const a=app(null,status);
  a.window.Portal.showWelcome();assert.match(a.html(),/data-center="updates"/);
  for(const role of ['student','parent','teacher']){a.window.Portal.showAuth(role);assert.match(a.html(),/data-center="updates"/)}
  assert.match(read('renderer/app.js'),/\(ac\?\.token\?\['sessions','history','inbox'\]:\[\]\)\.concat\('updates'\)\.map\(id=>'<button class="btn" data-center="'\+id/);
});
test('updates: the main process checks for a signed release without knowing the role',async t=>{
  const keys=crypto.generateKeyPairSync('ed25519',{privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});
  const trust=require('../desktop/trust.json'),saved={...trust},env=process.env.APPIMAGE,load=Module._load,platform=process.platform==='win32'?'win32':'linux';
  if(process.platform!==platform||!['x64','arm64'].includes(process.arch))return t.skip('no desktop build for this system');
  const updater={on(){},setFeedURL(){},checkForUpdates:async()=>({isUpdateAvailable:true,updateInfo:{version}})};
  let version='0.1.0',online=true;
  Module._load=(name,...a)=>name==='electron-updater'?{autoUpdater:updater}:name.includes('GenericProvider')?{GenericProvider:class{}}:name.includes('electronHttpExecutor')?{getNetSession:()=>({webRequest:{onBeforeRequest(){}}})}:load(name,...a);
  t.after(()=>{Module._load=load;Object.assign(trust,saved);if(env===undefined)delete process.env.APPIMAGE;else process.env.APPIMAGE=env});
  trust.publicKey=keys.publicKey;process.env.APPIMAGE='/tmp/Tutorly.AppImage';
  t.mock.method(globalThis,'fetch',async url=>{
    if(!online)throw Error('offline');
    const q=new URL(url).searchParams;
    const meta={channel:q.get('channel'),platform:q.get('platform'),arch:q.get('arch'),version,minimum:'0.1.0',notes:'n',schema:2,date:new Date().toISOString(),size:5,sha512:crypto.createHash('sha512').update('x').digest('base64')};
    return new Response(JSON.stringify(release.sign(meta,keys.privateKey)));
  });
  let update;
  const sent=[],dir=fs.mkdtempSync(path.join(os.tmpdir(),'updates-ui-'));
  require('../desktop/updater').configure({getPath:()=>dir,getVersion:()=>'0.1.0',isPackaged:true},{on(){},once(){},webContents:{once(){},send:(...a)=>sent.push(a)}},(name,fn)=>{update=(...a)=>fn(null,...a)},{});
  const check=async()=>{assert.equal(update('check').busy,true);for(let s;(s=update('status'));await settle())if(!s.busy)return s};
  update('prefs',{autoCheck:false,autoDownload:false,onExit:false,channel:'stable'});
  assert.equal((await check()).status,'currentVersion');
  version='0.2.0';
  const found=await check();
  assert.equal(found.status,'available');assert.equal(found.latest,'0.2.0');assert.deepEqual(sent,[['update:available','0.2.0']]);
  online=false;assert.equal((await check()).status,'failure');
});
