'use strict';
/* Проверка обновлений доступна каждой роли. Выполняется в окне программы (Electron или браузер), сервер уже задан в APP_CONFIG. */
module.exports=async function updates(){
  const $=q=>document.querySelector(q);
  const wait=async(f,what)=>{for(let i=0;i<150;i++){const r=f();if(r)return r;await new Promise(r=>setTimeout(r,40))}throw Error('updates timeout: '+what+' '+($('#portal .err')?.textContent||''))};
  const visible=el=>el&&el.getClientRects().length&&!el.closest('[inert]')?el:null;
  async function use(where){
    const b=await wait(()=>visible($(where+' [data-center="updates"]')),'button '+where);
    b.click();
    await wait(()=>visible($('dialog[open] progress')),'window');
    const check=[...document.querySelectorAll('dialog[open] button')].find(x=>x.textContent===I18N.t('modern.check'));
    check.click();
    await wait(()=>!check.isConnected&&visible($('dialog[open] progress')),'check');
    const error=$('dialog[open] > .err').textContent;
    if(error)throw Error(error);
    $('dialog[open] .sheet-head button').click();
    await wait(()=>!$('dialog[open]'),'close');
  }
  const seen=[];
  if(AppBridge.getAcct()?.role==='teacher'){$('#gearBtn').click();await use('#sheetBody');$('#closeBtn').click();seen.push('teacher');await Portal.logout()}
  await use('#portal');seen.push('welcome');
  for(const role of ['student','parent']){
    Portal.showAuth(role,{mode:'register'});await use('#portal');
    $('#a-name').value=role;$('#a-login').value='updates-'+role;$('#a-pass').value='long enough password 1';
    $('form[data-form=auth]').requestSubmit();
    await wait(()=>AppBridge.getAcct()?.role===role&&$('#portal [data-p="joinOpen"]'),role+' home');
    await use('#portal .p-bar');seen.push(role);
    await Portal.logout();
  }
  return seen.join(' ');
};
