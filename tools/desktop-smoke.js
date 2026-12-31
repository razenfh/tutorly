'use strict';
// Only a temporary profile and a loopback server. Run with electron tools/desktop-smoke.js.
const { app, session } = require('electron');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
app.disableHardwareAcceleration();
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-ui-'));
app.setPath('appData',dir);
app.setPath('userData',dir);
const server=require('../server/server').start({port:0,adminToken:require('crypto').randomUUID(),dataDir:path.join(dir,'server')});
let base;
server.then(s=>{base='http://127.0.0.1:'+s.port});
app.whenReady().then(()=>{
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(d,cb)=>cb({cancel:!base||new URL(d.url).origin!==base}));
});
app.once('browser-window-created',(_,win)=>{
  win.hide();
  win.webContents.setBackgroundThrottling(false);
  const wc=win.webContents;
  wc.once('did-finish-load',async()=>{
    try {
      const run = js=>wc.executeJavaScript(js);
      const metrics=await run(`(async()=>{
        const next=()=>new Promise(r=>setTimeout(r,20));
        for(let i=0;i<80&&!document.querySelector('[data-p="local"]');i++) await next();
        const boot=performance.now();
        if(Theme.get()!=='dark'||getComputedStyle(document.body).backgroundColor!=='rgb(0, 0, 0)')throw Error('black theme');
        Theme.set('auto');
        if(Theme.get()!=='auto')throw Error('system theme');
        Theme.set('light');
        if(document.documentElement.dataset.scheme!=='light')throw Error('light theme');
        Theme.set('dark');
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
      await run("document.getElementById('toast').hidden=true");
      for (const w of [1100,820,390]) {
        win.setContentSize(w,800);
        await new Promise(r=>setTimeout(r,200));
        if(await run("innerWidth>=820&&document.querySelector('.nav').scrollWidth>document.querySelector('.nav').clientWidth")) throw Error('nav overflow');
        const shot=await wc.capturePage();
        fs.writeFileSync(path.join(dir,w+'.png'),shot.toPNG());
        if(await run('document.documentElement.scrollWidth>innerWidth'))throw Error('overflow '+w);
      }
      console.log(dir);
      await server;
      const ok=await run(`(async()=>{
        const wait=async f=>{for(let i=0;i<120;i++){if(f())return;await new Promise(r=>setTimeout(r,40))}throw Error('timeout '+f.toString()+' '+(document.querySelector('.err')?.textContent||''))};
        window.APP_CONFIG.server='${base}';
        Portal.showAuth('teacher',{mode:'register'});
        await new Promise(r=>setTimeout(r,100));
        document.getElementById('a-name').value='Local test';
        document.getElementById('a-login').value='localtest';
        document.getElementById('a-pass').value=crypto.randomUUID();
        document.querySelector('form[data-form=auth]').requestSubmit();
        await wait(()=>window.AppBridge.getAcct()?.token);
        await wait(()=>document.querySelector('#status').textContent.includes(I18N.t('sync.ok')));
        const data=await Portal.api('POST','/api/sync',{since:0});
        if(!data.changes.lessons.length)throw Error('not synced');
        document.getElementById('gearBtn').click();
        document.querySelector('[data-center="history"]').click();
        await wait(()=>document.querySelector('dialog .card'));
        document.querySelector('dialog[open] .sheet-head button').click();
        document.querySelector('[data-center="updates"]').click();
        await wait(()=>document.querySelector('dialog progress'));
        document.querySelector('dialog[open] .sheet-head button').click();
        document.getElementById('closeBtn').click();
        document.querySelector('[data-a="openBoard"]').click();
        await wait(()=>Board._s()?.view.x===-Board._s()?.w/2);
        const state=Board._s();
        const pen={id:'preview',k:'pen',c:'#111827',sw:10,p:[0,0]};
        state.els.push(pen);
        const pixel=(x,y)=>document.querySelector('#boardCanvas').getContext('2d')
          .getImageData(Math.floor(x*state.dpr),Math.floor(y*state.dpr),1,1).data[0];
        for(const theme of ['light','dark']){
          Theme.set(theme);
          window.dispatchEvent(new Event('resize'));
          const fg=pixel(state.w/2,state.h/2);
          const bg=pixel(state.w/2+15,state.h/2);
          if(theme==='dark'?bg>60||fg<200:bg<180||fg>60)throw Error('canvas contrast '+theme+' '+fg+'/'+bg);
          if(pen.c!=='#111827')throw Error('ink was modified');
        }
        state.els.pop();
        await Board.close();
        return await AppBridge.flush();
      })()`);
      if(!ok)throw Error('save');
      if(!await run('('+require('./form-smoke')+')()'))throw Error('forms');
      await require('./homework-smoke')(win,base,dir);
      const local=JSON.parse(fs.readFileSync(path.join(dir,'tutorly','journal.json')));
      if(local.acct.token)throw Error('plaintext token');
      if(await run('('+require('./updates-smoke')+')()')!=='teacher welcome student parent')throw Error('updates');
      const palette=await fetch(base+'/palette.css');
      if(!palette.ok || !palette.headers.get('content-type').startsWith('text/css') ||
          !(await palette.text()).includes('--bg:#000000'))throw Error('web theme');
      await (await server).close();
      console.log('Electron UI, HTTP, sync, audit, updates, board, save OK');
      app.exit(0);
    } catch(e){ console.error(e);app.exit(1); }
  });
});
setTimeout(()=>app.exit(2),90000);
require('../main');
