'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {normalize}=require('../desktop/board-origin');
const trusted='file:///app/renderer/index.html';
const frame={url:trusted};
const contents={id:42,mainFrame:frame,getURL:()=>trusted,isDestroyed:()=>false};
const request={resourceType:'webSocket',method:'GET',webContentsId:42,frame,
  url:'wss://tutorly.bosko.dev/ws?room=example&key=example',
  requestHeaders:{Origin:'file://',Upgrade:'websocket'}};
test('normalizes Electron file origin for its own board only without changing other headers',()=>{
  assert.deepEqual(normalize(request,contents,trusted),{Origin:'null',Upgrade:'websocket'});
  assert.equal(request.requestHeaders.Origin,'file://');
  assert.deepEqual(normalize({...request,frame:null},contents,trusted),{Origin:'null',Upgrade:'websocket'});
  assert.deepEqual(normalize({...request,requestHeaders:{origin:'file://'}},contents,trusted),{origin:'null'});
});
test('does not normalize browser, different server, different renderer or non-board requests',()=>{
  for(const d of [
    {...request,requestHeaders:{Origin:'https://evil.example'}},
    {...request,requestHeaders:{Origin:'null'}},
    {...request,requestHeaders:{Origin:'file://',origin:'file://'}},
    {...request,webContentsId:43,frame:null},
    {...request,frame:{url:trusted}},
    {...request,url:'wss://evil.example/ws'},
    {...request,url:'wss://tutorly.bosko.dev.evil.example/ws'},
    {...request,url:'wss://tutorly.bosko.dev/other'},
    {...request,url:'ws://tutorly.bosko.dev/ws'},
    {...request,resourceType:'xhr'},
    {...request,method:'POST'},
  ]) assert.equal(normalize(d,contents,trusted),null);
  assert.equal(normalize(request,{...contents,getURL:()=> 'https://evil.example'},trusted),null);
  assert.equal(normalize(request,{...contents,isDestroyed:()=>true},trusted),null);
});
