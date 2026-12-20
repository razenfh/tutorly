import React, { useState } from 'react';
import { Image, View } from 'react-native';
import * as Picker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import { Btn, T, row } from './ui';
import { tr } from './tr';

export async function uploadPhotos(items,acct) {
  const ids=[];
  for(const item of items){
    if(!item.id){
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),45000);
      try{
        const result=await fetch(acct.server+'/api/photos',{
          method:'POST',headers:{Authorization:'Bearer '+acct.token},
          body:new File(item.uri),signal:controller.signal,redirect:'error'
        });
        if(!result.ok)throw Error(tr(result.status===429?'photo.rate':result.status===413?'photo.limits':'photo.failed'));
        const {id}=await result.json();
        if(!/^[a-f0-9]{24}$/.test(id))throw Error(tr('photo.failed'));
        item.id=id;
      }finally{clearTimeout(timer);}
    }
    ids.push(item.id);
  }
  return ids;
}

export function HomeworkPhotos({items,setItems,acct,saving,setErr}){
  const [picking,setPicking]=useState(false);
  const disabled=saving||picking;
  async function choose(camera){
    setPicking(true);
    try{
      if(camera&&!(await Picker.requestCameraPermissionsAsync()).granted)return setErr(tr('photo.permission'));
      const options={mediaTypes:['images'],quality:1,exif:false};
      const result=camera?await Picker.launchCameraAsync(options):
        await Picker.launchImageLibraryAsync({...options,allowsMultipleSelection:true,selectionLimit:6-items.length});
      if(result.canceled)return;
      if(items.length+result.assets.length>6)return setErr(tr('photo.limits'));
      const added=[];
      for(const asset of result.assets){
        const {width,height,uri}=asset;
        if(!width||!height||width*height>64000000)throw Error();
        const ctx=ImageManipulator.manipulate(uri);
        if(Math.max(width,height)>2560)ctx.resize(width>height?{width:2560}:{height:2560});
        const image=await ctx.renderAsync();
        try{
          const file=await image.saveAsync({format:SaveFormat.JPEG,compress:0.94});
          added.push({uri:file.uri});
        }finally{image.release();ctx.release();}
      }
      setItems([...items,...added]);setErr('');
    }catch{setErr(tr('photo.failed'));}
    finally{setPicking(false);}
  }
  function move(i,offset){
    const copy=items.slice();
    copy.splice(i+offset,0,...copy.splice(i,1));setItems(copy);
  }
  return <View style={{gap:8}}>
    <T bold>{tr('photo.title')} · {items.length}/6</T>
    <View style={row}>
      <Btn small disabled={disabled||items.length>=6} title={tr('photo.gallery')} onPress={()=>choose(false)} />
      <Btn small disabled={disabled||items.length>=6} title={tr('photo.camera')} onPress={()=>choose(true)} />
    </View>
    {items.map((item,i)=><View key={item.uri||item.id} style={{gap:6}}>
      <Image accessibilityLabel={tr('photo.title')+' '+(i+1)} style={{height:180,width:'100%'}} resizeMode="contain"
        onError={()=>setErr(tr('photo.failed'))} source={item.uri?{uri:item.uri}:
          {uri:acct.server+'/api/photos/'+item.id,headers:{Authorization:'Bearer '+acct.token},cache:'reload'}}/>
      <View style={row}>
        <Btn small disabled={disabled||!i} title={'↑ '+tr('photo.prev')} onPress={()=>move(i,-1)} />
        <Btn small disabled={disabled||i===items.length-1} title={'↓ '+tr('photo.next')} onPress={()=>move(i,1)} />
        <Btn small disabled={disabled} title={tr('common.delete')} onPress={()=>setItems(items.filter((_,j)=>i!==j))} />
      </View>
    </View>)}
  </View>;
}
