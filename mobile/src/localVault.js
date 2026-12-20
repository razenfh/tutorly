'use strict';

// Only the device key goes in SecureStore. Large snapshots stay in SQLite.
const keyName='tutorly-data-key-v1';
const prefix='aes1:';
function createVault(Crypto,secure){
  let keyPromise;
  async function loadKey(create){
    const saved=await secure.getItemAsync(keyName);
    if(saved)return Crypto.AESEncryptionKey.import(saved,'base64');
    if(!create)throw Error('Missing device key');
    const key=await Crypto.AESEncryptionKey.generate(Crypto.AESKeySize.AES256);
    const encoded=await key.encoded('base64');
    await secure.setItemAsync(keyName,encoded);
    if(await secure.getItemAsync(keyName)!==encoded)throw Error('Device key unavailable');
    return key;
  }
  function deviceKey(create){
    if(!keyPromise)keyPromise=loadKey(create).catch(e=>{keyPromise=null;throw e});
    return keyPromise;
  }
  const bytes=text=>new TextEncoder().encode(text);
  const options=owner=>({additionalData:bytes(prefix+owner)});
  return {
    isSealed:value=>value.startsWith(prefix),
    async seal(owner,text){
      const sealed=await Crypto.aesEncryptAsync(bytes(text),await deviceKey(true),options(owner));
      return prefix+await sealed.combined('base64');
    },
    async open(owner,value){
      if(!value.startsWith(prefix))throw Error('Invalid snapshot');
      const sealed=Crypto.AESSealedData.fromCombined(value.slice(prefix.length));
      return new TextDecoder().decode(await Crypto.aesDecryptAsync(sealed,await deviceKey(false),options(owner)));
    }
  };
}

// Read-only course data is tied to the active session, never to a reusable login.
// No room capabilities, passwords or bearer tokens are included in the payload.
const lifetime=24*60*60*1000;
function createCourseCache(SQLite,vault){
  let db,queue=Promise.resolve();
  const scope=acct=>JSON.stringify(['courses',acct.server,acct.id,acct.role,acct.token]);
  function serial(action){
    const run=async()=>{
      if(!db){
        const connection=await SQLite.openDatabaseAsync('tutorly.db');
        await connection.execAsync('CREATE TABLE IF NOT EXISTS course_cache(slot INTEGER PRIMARY KEY, data TEXT NOT NULL)');
        db=connection;
      }
      return action(db);
    };
    queue=queue.then(run,run);
    return queue;
  }
  const clear=()=>serial(db=>db.runAsync('DELETE FROM course_cache WHERE slot=1'));
  return {
    clear,
    save(acct,courses,time=Date.now()){
      const text=JSON.stringify({time,courses},(k,v)=>['room','token','password','tk','sk','vk'].includes(k)?undefined:v);
      return serial(async db=>{
        const value=await vault.seal(scope(acct),text);
        await db.runAsync('INSERT OR REPLACE INTO course_cache(slot,data) VALUES(1,?)',value);
      });
    },
    load(acct,now=Date.now()){
      return serial(async db=>{
        const row=await db.getFirstAsync('SELECT data FROM course_cache WHERE slot=1');
        if(!row)return null;
        const data=JSON.parse(await vault.open(scope(acct),row.data));
        if(!Number.isFinite(data.time)||data.time>now||now-data.time>=lifetime){
          await db.runAsync('DELETE FROM course_cache WHERE slot=1');
          return null;
        }
        return data;
      });
    }
  };
}
module.exports={createVault,createCourseCache};
