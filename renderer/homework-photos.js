'use strict';
window.homeworkPhotos=function(root,ids,server,t,showErr){
  const life=new AbortController(), signal=life.signal;
  const list=ids.map(id=>({id}));
  const picker=document.createElement('input');
  picker.type='file'; picker.multiple=true; picker.accept='image/jpeg,image/png,image/webp'; picker.hidden=true;
  const add=document.createElement('button'), hint=document.createElement('div'), gallery=document.createElement('div');
  add.type='button'; add.className='btn small'; add.textContent=t('photo.add');
  hint.className='muted'; hint.textContent=t(server?'photo.hint':'photo.login');
  gallery.className='hw-previews'; root.append(picker,add,hint,gallery);
  let busy=false;
  function render(){
    add.disabled=busy||!server||list.length>=6;
    add.textContent=t(busy?'photo.busy':'photo.add');
    gallery.replaceChildren();
    list.forEach((p,i)=>{
      const card=document.createElement('div'),img=document.createElement('img');
      img.alt=t('photo.title')+' '+(i+1);
      if(p.url)img.src=p.url;
      card.append(img);
      function action(label,symbol,disabled,fn){
        const b=document.createElement('button');
        b.type='button';b.className='btn small';b.disabled=busy||disabled;
        b.title=t(label);b.setAttribute('aria-label',b.title+' '+(i+1));b.textContent=symbol;
        b.onclick=()=>{fn();render();};card.append(b);
      }
      const swap=j=>{[list[i],list[j]]=[list[j],list[i]];};
      action('photo.prev','↑',!i,()=>swap(i-1));
      action('photo.next','↓',i===list.length-1,()=>swap(i+1));
      action('common.delete','×',false,()=>{list.splice(i,1);if(p.url)URL.revokeObjectURL(p.url);});
      gallery.append(card);
    });
  }
  function accept(files){
    if(busy||!server)return;
    if(list.length+files.length>6||files.some(f=>f.size>10485760))return showErr(t('photo.limits'));
    if(files.some(f=>!/^image\/(webp|jpeg|png)$/.test(f.type)))return showErr(t('photo.failed'));
    for(const file of files)list.push({file,url:URL.createObjectURL(file)});
    render();
  }
  add.onclick=()=>picker.click();
  picker.onchange=()=>{accept([...picker.files]);picker.value='';};
  const area=root.closest('#sheet');
  for(const name of ['dragover','drop','dragleave','paste'])area.addEventListener(name,e=>{
    if(name==='dragleave'){root.classList.remove('drag');return;}
    const data=e.clipboardData||e.dataTransfer;
    if(!data?.types.includes('Files'))return;
    e.preventDefault();root.classList.toggle('drag',name==='dragover');
    if(name!=='dragover')accept([...data.files]);
  },{signal});
  const request=(path,body)=>fetch(server.url+'/api/photos'+path,{
    headers:{Authorization:'Bearer '+server.token},method:body?'POST':'GET',body,redirect:'error',
    signal:AbortSignal.any([signal,AbortSignal.timeout(45000)])
  });
  if(server)for(const p of list)request('/'+encodeURIComponent(p.id)).then(async r=>{
    if(!r.ok)throw Error();
    const blob=await r.blob();
    if(!signal.aborted&&list.includes(p)){p.url=URL.createObjectURL(blob);render();}
  }).catch(()=>{if(!signal.aborted)showErr(t('photo.failed'));});
  render();
  return {
    async save(){
      busy=true;render();
      try{
        for(const p of list)if(!p.id){
          const r=await request('',p.file);
          if(!r.ok)throw Error(t(r.status===429?'photo.rate':r.status===413?'photo.limits':'photo.failed'));
          const {id}=await r.json();
          if(!/^[a-f0-9]{24}$/.test(id))throw Error();
          p.id=id;
        }
        return list.map(p=>p.id);
      }finally{busy=false;render();}
    },
    close(){life.abort();for(const p of list)if(p.url)URL.revokeObjectURL(p.url);}
  };
};
