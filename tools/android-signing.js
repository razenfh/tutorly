'use strict';
// Expo's generated release variant may otherwise inherit the development keystore.
const fs=require('node:fs');
const file='android/app/build.gradle';
const gradle=fs.readFileSync(file,'utf8');
const pattern=/(^\s*release\s*\{[^{}]*?)signingConfig\s+signingConfigs\.debug/m;
if(!pattern.test(gradle))throw Error('Review signing block in generated Expo template');
const keys=['ANDROID_KEYSTORE_BASE64','ANDROID_STORE_PASSWORD','ANDROID_KEY_ALIAS','ANDROID_KEY_PASSWORD'];
const count=keys.filter(k=>process.env[k]).length;
if(count&&count!==keys.length)throw Error('Incomplete Android signing configuration');
if(count)fs.writeFileSync(process.env.RUNNER_TEMP+'/upload.jks',Buffer.from(process.env.ANDROID_KEYSTORE_BASE64,'base64'),{mode:0o600});
else console.log('::warning::No Android signing key. APK and AAB will be unsigned.');
const config=count? `signingConfig signingConfigs.create("tutorlyRelease") {
                storeFile file(System.getenv("RUNNER_TEMP") + "/upload.jks")
                storePassword System.getenv("ANDROID_STORE_PASSWORD")
                keyAlias System.getenv("ANDROID_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_KEY_PASSWORD")
            }` : 'signingConfig null';
fs.writeFileSync(file,gradle.replace(pattern,'$1'+config));
