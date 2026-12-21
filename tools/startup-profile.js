'use strict';
// Launch a real Electron process with new and reused profiles. Keep the OS cache intact.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const root=path.join(__dirname,'..');
if(!process.versions.electron){
  const {execFileSync:exec}=require('node:child_process');
  const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-start-'));
  const before=temp(),opts={cwd:root,windowsHide:true};
  const archive=exec('git',['archive','87935b6','main.js','preload.js','renderer'],{...opts,maxBuffer:32*1024*1024});
  exec('tar',['-xf','-','-C',before],{...opts,input:archive});
  const results={before:[],after:[]};
  for(let round=0;round<3;round++)for(const name of (round%2?['after','before']:['before','after'])){
    const dir=temp(),pair={};
    for(const phase of ['fresh','repeat']){
      const out=exec(require('electron'),[__filename,name==='before'?before:root,dir,String(Date.now())],
        {...opts,timeout:25000,encoding:'utf8'});
      pair[phase]=Number(out.match(/readyMs=(\d+)/)[1]);
    }
    results[name].push(pair);
  }
  console.log(JSON.stringify(results));
}else{
  const {app,session}=require('electron');
  const [source,dir,start]=process.argv.slice(2);
  app.setPath('appData',dir);
  app.setPath('userData',dir);
  app.whenReady().then(()=>{
    session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true}));
  });
  app.once('browser-window-created',(_,win)=>{
    win.hide();
    win.webContents.once('did-finish-load',async()=>{
      const ms=await win.webContents.executeJavaScript(`(async()=>{
        for(let i=0;i<250;i++){
          if(document.querySelector('[data-p="local"]'))return Date.now();
          await new Promise(resolve=>setTimeout(resolve,10));
        }
        return 0;
      })()`);
      if(!ms)return app.exit(1);
      console.log('readyMs='+(ms-Number(start)));
      app.quit();
    });
  });
  setTimeout(()=>app.exit(2),18000).unref();
  require(path.join(source,'main.js'));
}
