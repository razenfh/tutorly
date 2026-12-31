'use strict';
const http=require('node:http'),crypto=require('node:crypto');
const random=()=>crypto.randomBytes(32).toString('base64url');
const escape=s=>s.replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
/* Google sign-in for a native app (RFC 8252, PKCE). The browser returns a one-time code to a loopback
   port on this computer. Nobody who only knows the sign-in link can receive it, and the code is
   useless without the verifier, which never leaves the program. */
function login({server,open,lang='',done='',timeout=300000}){
  const state=random(),verifier=random();
  const challenge=crypto.createHash('sha256').update(verifier).digest('base64url');
  let settle,timer;
  const result=new Promise((resolve,reject)=>{
    settle=(code,value)=>{
      clearTimeout(timer);
      listener.close();
      if(code)reject(Object.assign(Error(code),{code}));else resolve(value);
    };
  });
  const listener=http.createServer((req,res)=>{
    let url;
    try{url=new URL(req.url,'http://127.0.0.1')}catch{/* answered below */}
    const code=url?.searchParams.get('code')||'';
    const ok=req.method==='GET'&&url?.pathname==='/auth/google'&&url.searchParams.get('state')===state&&/^[\w-]{43}$/.test(code);
    res.writeHead(ok?200:404,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer',
      'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff',Connection:'close'});
    // Other requests are ignored: a wrong state must not end the real sign-in.
    if(!ok)return res.end();
    res.end('<!doctype html><meta charset="utf-8"><title>Tutorly</title><p>'+escape(done)+'</p>');
    settle(null,{code,verifier});
  });
  listener.on('error',()=>settle('failed'));
  listener.listen(0,'127.0.0.1',async()=>{
    if(!listener.listening)return; // cancelled before the port was ready
    timer=setTimeout(()=>settle('timeout'),timeout);
    const query=new URLSearchParams({challenge,state,port:listener.address().port,lang});
    try{await open(server+'/auth/google?'+query)}catch{settle('failed')}
  });
  return {result,cancel:()=>settle('cancelled')};
}
module.exports={login};
