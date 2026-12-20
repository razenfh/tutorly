'use strict';
// No real profile, sockets or credentials. Run with electron tools/desktop-smoke.js.
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-ui-'));
app.setPath('appData',dir);
app.setPath('userData',dir);
app.whenReady().then(()=>{
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,cb)=>cb({cancel:true}));
});
app.on('browser-window-created',(_,win)=>{
  win.hide();
  const wc=win.webContents;
  wc.once('did-finish-load',async()=>{
    try {
      const run = js=>wc.executeJavaScript(js);
      const metrics=await run(`(async()=>{
        const next=()=>new Promise(r=>setTimeout(r,20));
        for(let i=0;i<80&&!document.querySelector('[data-p="local"]');i++) await next();
        const boot=performance.now();
        document.querySelector('[data-p="local"]').click();
        await next();
        document.querySelector('[data-a="demo"]').click();
        await next();
        if(!document.querySelector('.lesson'))throw Error('demo');
        const start=performance.now();
        for(let i=0;i<20;i++){
          document.querySelector('[data-tab="'+(i%2?'schedule':'students')+'"]').click();
          await Promise.resolve();
          document.body.getBoundingClientRect();
        }
        return {bootMs:boot,tabsMs:performance.now()-start};
      })()`);
      metrics.rssMiB=app.getAppMetrics().reduce((a,m)=>a+m.memory.workingSetSize,0)/1024;
      console.log(JSON.stringify(metrics));
      for (const w of [1100,820,390]) {
        win.setContentSize(w,800);
        await new Promise(r=>setTimeout(r,200));
        if(await run("innerWidth>=820&&document.querySelector('.nav').scrollWidth>document.querySelector('.nav').clientWidth")) throw Error('nav overflow');
        const shot=await wc.capturePage();
        fs.writeFileSync(path.join(dir,w+'.png'),shot.toPNG());
        if(await run('document.documentElement.scrollWidth>innerWidth'))throw Error('overflow '+w);
      }
      console.log(dir);
      app.exit(0);
    } catch(e){ console.error(e);app.exit(1); }
  });
});
setTimeout(()=>app.exit(2),18000);
require('../main');
