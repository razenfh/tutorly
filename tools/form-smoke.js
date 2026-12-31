'use strict';
/* Окно правки открыто, пока ту же запись меняют в другом месте. Выполняется в окне программы (Electron или браузер) с учителем,
   у которого есть синхронизированное домашнее задание со статусом «задано». */
module.exports=async function forms(){
  const $=q=>document.querySelector(q),key=I18N.t;
  const wait=async(f,what)=>{for(let i=0;i<150;i++){const r=await f();if(r)return r;await new Promise(r=>setTimeout(r,40))}throw Error('form timeout: '+what)};
  const server=()=>Portal.api('POST','/api/sync',{since:0});
  const {id}=(await server()).changes.homework.find(h=>h.status==='given');
  const record=async()=>(await server()).changes.homework.find(h=>h.id===id);
  // The same record changed on another device, then received by this one.
  const card=()=>$('#main button[data-a="editHw"][data-id="'+id+'"]')?.closest('article');
  async function elsewhere(patch,received){
    const s=await server();
    await Portal.api('POST','/api/sync',{since:s.rev,changes:patch?{homework:[{...s.changes.homework.find(h=>h.id===id),...patch,u:Date.now()}]}:{tomb:[{k:'homework',id,u:Date.now()}]}});
    window.dispatchEvent(new Event('online'));
    await wait(()=>received(card()),'sync');
  }
  const open=async()=>{
    $('[data-tab="homework"]').click();await new Promise(r=>setTimeout(r,60)); // the tab is redrawn after the click
    (await wait(card,'card')).querySelector('button').click();await wait(()=>!$('#overlay').hidden,'form');
  };
  const save=async()=>{$('[data-a="sheetSave"]').click();await new Promise(r=>setTimeout(r,150))};
  const closed=()=>wait(()=>$('#overlay').hidden,'close');
  const warned=text=>{if($('#overlay').hidden||$('#sheetErr').hidden||!$('#sheetErr').textContent.startsWith(text))throw Error('no warning "'+text+'": overlay '+$('#overlay').hidden+', '+$('#sheetErr')?.textContent+', button '+$('[data-a="sheetSave"]')?.disabled)};

  await open();$('#h-text').value='Исправленный текст';
  await elsewhere({status:'submitted'},el=>el?.querySelector('[data-a="hwAccept"]'));
  await save();await closed();
  await wait(async()=>{const h=await record();return h.text==='Исправленный текст'&&h.status==='submitted'},'submission kept');

  await open();$('input[name="h-status"][value="checked"]').click();
  await elsewhere({status:'returned',comment:'с другого устройства'},el=>el?.textContent.includes('с другого устройства'));
  await save();warned(key('form.changed').split('{')[0]);
  if((await record()).status!=='returned')throw Error('saved without a second look');
  await save();await closed();
  await wait(async()=>{const h=await record();return h.status==='checked'&&h.comment==='с другого устройства'},'confirmed');

  await open();$('#h-text').value='После удаления';
  await elsewhere(null,el=>!el);
  await save();warned(key('form.deleted'));
  await save();await closed();
  await wait(async()=>(await record())?.text==='После удаления','restored');
  return true;
};
