'use strict';
const path=require('node:path');
const {read,write}=require('../server/storage');
const release=require('../server/release');
const trust=require('./trust.json');
const {check}=require('./guard');

async function latest(spec,config=trust,request=fetch){
  const origin=new URL(config.origin);
  check(origin.protocol==='https:'&&origin.origin===config.origin&&config.publicKey);
  const url=origin.origin+'/api/updates/latest?'+new URLSearchParams({channel:spec.channel,platform:spec.platform,arch:spec.arch});
  const r=await request(url,{signal:AbortSignal.timeout(20000),redirect:'error',cache:'no-store'});
  check(r.ok);
  const chunks=[];
  let size=0;
  for await (const chunk of r.body){
    size+=chunk.length;check(size<=131072);chunks.push(chunk);
  }
  return release.verify(JSON.parse(Buffer.concat(chunks).toString()),config.publicKey,spec);
}
async function verifyInstall(file,previous,spec,load=latest){
  const current=await load(spec);
  check(current.version===previous.version&&current.sha512===previous.sha512&&release.compare(current.version,spec.current)>0);
  await release.verifyFile(file,current);
}
function configure(app,win,handle,files){
  const settings=path.join(app.getPath('userData'),'updates.json');
  const saved=read(settings,x=>x.prefs&&x.floor)||{prefs:{autoCheck:true,autoDownload:true,onExit:false,channel:'stable'},floor:{}};
  const state={current:app.getVersion(),prefs:saved.prefs,status:'idle',checked:saved.checked||null,busy:false};
  const spec=()=>({current:state.current,channel:state.prefs.channel,arch:process.arch,platform:process.platform,floor:saved.floor[state.prefs.channel]});
  let updater,meta,artifact,retry,installing=false,attempts=0;
  const supported=app.isPackaged&&trust.publicKey&&(process.platform==='win32'||(process.platform==='linux'&&process.env.APPIMAGE));
  if(!supported)state.status='unsigned';
  function init(){
    if(updater)return;
    const {GenericProvider}=require('electron-updater/out/providers/GenericProvider');
    const {getNetSession}=require('electron-updater/out/electronHttpExecutor');
    // The updater receives only reconstructed, verified fields. No command or URL is taken from a response.
    class SignedProvider extends GenericProvider {
      async getLatestVersion(){return release.manifest(meta)}
    }
    getNetSession().webRequest.onBeforeRequest((details,done)=>{
      const expected=meta&&trust.origin+'/api/updates/'+release.target(meta)+'/'+release.filename(meta);
      done({cancel:details.url!==expected});
    });
    updater=require('electron-updater').autoUpdater;
    updater.autoDownload=false;
    updater.autoInstallOnAppQuit=false;
    updater.allowDowngrade=false;
    updater.disableDifferentialDownload=true;
    updater.disableWebInstaller=true;
    updater.logger=null;
    updater.on('error',()=>{state.status='failure'});
    updater.on('download-progress',p=>{state.percent=p.percent;state.speed=p.bytesPerSecond});
    updater.providerClass=SignedProvider;
  }
  const store=()=>write(settings,{prefs:state.prefs,floor:saved.floor,checked:state.checked});
  async function run(action){
    if(!supported||state.busy||installing)return;
    state.busy=true;
    clearTimeout(retry);
    try{
      init();
      if(action==='install'){
        check(state.status==='ready'&&artifact);
        await verifyInstall(artifact,meta,spec());
        check(await win.webContents.executeJavaScript('window.AppBridge.flush()'));
        await files.drain();
        installing=true;
        updater.quitAndInstall(false,true);
        if(state.status==='failure')installing=false;
        return;
      }
      state.status='checking';state.checked=Date.now();store();
      const m=await latest(spec());
      if(action==='download')check(m.sha512===meta?.sha512);
      meta=m;artifact=null;
      state.latest=m.version;state.notes=m.notes;state.size=m.size;state.percent=0;state.speed=0;
      if(release.compare(m.version,state.current)<=0){state.status='currentVersion';return}
      saved.floor[m.channel]=m.version;store();
      updater.allowPrerelease=m.channel==='beta';
      updater.setFeedURL({provider:'custom',updateProvider:updater.providerClass,url:trust.origin+'/api/updates/'+release.target(m)+'/'});
      const result=await updater.checkForUpdates();
      check(result?.isUpdateAvailable&&result.updateInfo.version===m.version);
      state.status='available';
      if(saved.notified!==m.version){
        saved.notified=m.version;
        win.webContents.send('update:available',m.version);
      }
      if(action!=='download'&&!state.prefs.autoDownload)return;
      state.status='downloading';
      [artifact]=await updater.downloadUpdate();
      await release.verifyFile(artifact,m);
      state.percent=100;state.speed=0;state.status='ready';attempts=0;
    }catch{
      state.status='failure';artifact=null;
      if(action!=='install'&&state.prefs.autoCheck&&attempts++<3){
        retry=setTimeout(()=>run('check'),(30000+Math.random()*5000)*2**attempts);
        retry.unref();
      }
    }finally{state.busy=false}
  }
  handle('update',(_,action,prefs)=>{
    check(['prefs','check','status','download','install'].includes(action));
    if(action==='prefs'&&!state.busy){
      const {autoCheck,autoDownload,onExit,channel}=prefs;
      check([autoCheck,autoDownload,onExit].every(x=>typeof x==='boolean')&&['stable','beta'].includes(channel));
      if(channel!==state.prefs.channel){meta=null;artifact=null;state.status=supported?'idle':'unsigned';state.latest='';state.notes='';state.percent=0}
      state.prefs={autoCheck,autoDownload,onExit,channel};store();clearTimeout(retry);
    }else if(action==='check'||(action==='download'&&state.status==='available')||(action==='install'&&state.status==='ready'))void run(action);
    return {...state};
  });
  if(!supported)return;
  const checkAuto=()=>{if(state.prefs.autoCheck&&state.status!=='ready')void run('check')};
  win.webContents.once('did-finish-load',checkAuto);
  const timer=setInterval(checkAuto,6*3600000);
  timer.unref();
  win.on('close',e=>{
    if(!installing&&state.prefs.onExit&&state.status==='ready'){
      e.preventDefault();
      if(!state.busy)void run('install').then(()=>{if(!installing)win.close()});
    }
  });
  win.once('closed',()=>{clearTimeout(retry);clearInterval(timer)});
}
module.exports={configure,latest,verifyInstall};
