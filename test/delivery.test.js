'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {parse,finalize}=require('../tools/delivery');
const release=require('../server/release');
test('tag policy, real signatures using ephemeral keys, update compatibility and unsigned fallback',async()=>{
  assert.equal(parse('v2.1.4').channel,'stable');
  for(const tag of ['v1.0','v1.0.1-rc','v1.0.0-beta.02','latest','v1.0.0/../test'])assert.throws(()=>parse(tag));
  const spec=parse('v2.1.4-beta.2');
  assert.equal(spec.channel,'beta');
  const keys=crypto.generateKeyPairSync('ed25519');
  const publicKey=keys.publicKey.export({type:'spki',format:'pem'});
  const secret=keys.privateKey.export({type:'pkcs8',format:'pem'});
  for(const signed of [true,false]){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tutorly-sign-'));
    for(const name of ['NOTES.md','Tutorly-'+spec.version+'.exe','Tutorly-'+spec.version+'.AppImage']){
      fs.writeFileSync(path.join(dir,name),'test fixture '+name);
    }
    await finalize(dir,spec,signed?{RELEASE_PUBLIC_KEY:publicKey,RELEASE_PRIVATE_KEY:secret}:{});
    const sums=fs.readFileSync(path.join(dir,'SHA256SUMS'));
    assert.equal(fs.existsSync(path.join(dir,'SHA256SUMS.sig')),signed);
    if(signed)assert.ok(crypto.verify(null,sums,publicKey,fs.readFileSync(path.join(dir,'SHA256SUMS.sig'))));
    for(const platform of ['linux','win32']){
      const file=path.join(dir,platform+'-release.json');
      assert.equal(fs.existsSync(file),signed);
      if(signed){
        const meta=release.verify(JSON.parse(fs.readFileSync(file)),publicKey,{platform,arch:'x64',channel:'beta'});
        await release.verifyFile(path.join(dir,release.filename(meta)),meta);
      }
    }
  }
});
