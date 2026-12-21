'use strict';
const {BrowserWindow}=require('electron');
const {once}=require('node:events');
const fs=require('node:fs'),path=require('node:path');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
module.exports=async function homework(win,base,dir){
  const run=js=>win.webContents.executeJavaScript(js);
  async function wait(fn,label){
    for(let i=0;i<100;i++){const result=await fn();if(result)return result;await delay(100);}
    throw Error('Homework timeout: '+label);
  }
  async function shot(window,name){
    await delay(250);
    fs.writeFileSync(path.join(dir,name+'.png'),(await window.webContents.capturePage()).toPNG());
  }
  win.setContentSize(1100,830);
  await delay(180);
  const sid=await run(`(async()=>{
    const $=q=>document.querySelector(q);
    const frame=()=>new Promise(r=>setTimeout(r,150));
    $('[data-tab=students]').click();await frame();
    const course=$('[data-a=viewerLink]'),id=course.dataset.id;
    course.click();$('#closeBtn').click();
    $('[data-tab=homework]').click();await frame();$('[data-a=addHw]').click();
    $('#h-student').value=id;$('#h-text').value='Решите уравнения на доске';
    for(const [i,type] of ['drop','paste'].entries()){
      const c=document.createElement('canvas');c.width=780;c.height=290;
      const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,780,290);
      ctx.fillStyle='#222';ctx.font='26px sans-serif';ctx.fillText('Задание '+(i+1),48,64);
      ctx.font='42px serif';ctx.fillText(i?'3x + 7 = 19':'x² − 5x + 6 = 0',48,154);
      const transfer=new DataTransfer();
      transfer.items.add(new File([await new Promise(r=>c.toBlob(r))],i+'.png',{type:'image/png'}));
      $('#h-photos').dispatchEvent(type==='drop'?new DragEvent(type,{dataTransfer:transfer,bubbles:true}):new ClipboardEvent(type,{clipboardData:transfer,bubbles:true}));
    }
    const cards=$('.hw-previews');
    if(cards.children.length!==2)throw Error('missing previews');
    const src=cards.querySelector('img').src;
    cards.querySelectorAll('button')[1].click();
    if(cards.lastChild.querySelector('img').src!==src)throw Error('reorder');
    cards.lastChild.querySelector('button').click();
    $('#toast').hidden=true;$('#h-photos').scrollIntoView({block:'center'});
    return id;
  })()`);
  await shot(win,'assignment');
  win.setContentSize(390,830);await delay(150);
  await run("document.querySelector('#h-photos').scrollIntoView({block:'center'})");
  if(await run("document.querySelector('#sheetBody').scrollWidth>document.querySelector('#sheetBody').clientWidth+1"))throw Error('photo overflow');
  await shot(win,'assignment-small');
  await run("document.querySelector('[data-a=sheetSave]').click()");
  const data=()=>run("Portal.api('POST','/api/sync',{since:0}).then(r=>r.changes)");
  const vk=await wait(async()=>{
    const d=await data();
    return d.homework.find(h=>h.photos?.length===2)&&d.students.find(s=>s.id===sid)?.vk;
  },'sync');
  const child=new BrowserWindow({show:false,width:1000,height:800,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const wc=child.webContents,student=js=>wc.executeJavaScript(js);
  const link=base+'/s/'+vk;
  const button="Array.from(document.querySelectorAll('li.hw')).find(x=>x.textContent.includes('Решите уравнения'))";
  async function visit(){
    await child.loadURL(link);
    await wait(()=>student('!!('+button+')'),'student course');
  }
  await visit();
  const loaded=once(wc,'did-finish-load');
  await student(button+".querySelector('button').click()");
  await loaded;
  await wait(()=>student("window.Board?._s()?.els.filter(e=>e.photo).length===2"),'board pages');
  await wait(()=>student(`(()=>{
    const im=Board._s(),v=im.view,p=im.els[0];
    const ctx=document.querySelector('#boardCanvas').getContext('2d');
    const pixels=ctx.getImageData((p.x-v.x)*v.z*im.dpr+20,(p.y-v.y)*v.z*im.dpr+20,100,50).data;
    return pixels[0]>250;
  })()`),'photo pixels');
  await student("document.querySelector('[data-b=tool][data-v=pen]').click()");
  const {x,y}=await student("(()=>{const r=document.querySelector('#boardCanvas').getBoundingClientRect();return {x:Math.round(r.x+430),y:Math.round(r.y+175)}})()");
  for(const [type,dx,dy] of [['mouseDown',0,0],['mouseMove',16,12],['mouseMove',50,-24],['mouseUp',50,-24]]){
    wc.sendInputEvent({type,x:x+dx,y:y+dy,button:'left',clickCount:1,modifiers:type==='mouseMove'?['leftButtonDown']:[]});
    await delay(50);
  }
  await wait(()=>student("Board._s().els.some(e=>e.k==='pen')&&!Board._s().sync.touched&&!Board._s().sync.pend.size"),'stroke ack');
  await student(`(()=>{
    const s=Board._s(),el=s.els.find(e=>e.k==='pen');
    const x=(el.p[0]-s.view.x)*s.view.z*s.dpr,y=(el.p[1]-s.view.y)*s.view.z*s.dpr;
    const pixels=document.querySelector('#boardCanvas').getContext('2d').getImageData(x-4,y-4,9,9).data;
    if(!pixels.some((v,i)=>i%4===0&&v<90))throw Error('invisible ink '+JSON.stringify(el.p));
  })()`);
  wc.invalidate();
  await delay(250);
  await wc.capturePage();
  await shot(child,'student-board');
  fs.writeFileSync(path.join(dir,'solution.png'),Buffer.from(await student("document.querySelector('#boardCanvas').toDataURL().split(',')[1]"),'base64'));
  if(!await student("(()=>{const s=Board._s(),y=s.view.y;document.querySelector('#hwPages button:last-child').click();return s.view.y>y})()"))throw Error('page switch');
  await visit();
  await student(button+".querySelectorAll('button')[1].click()");
  await wait(async()=>(await data()).homework.some(h=>h.photos?.length===2&&h.status==='submitted'),'submission');
  child.destroy();
  console.log('Homework drag, paste, reorder, publish, student board, ink and submission OK');
};
