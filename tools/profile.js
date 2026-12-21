'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createJournal } = require('../server/journal');
const j = createJournal(fs.mkdtempSync(path.join(os.tmpdir(), 'tutorly-perf-')));
const lessons = Array.from({length:10000}, (_, i) => ({id:'l'+i,u:i+1,date:'2026-12-20',time:'12:00',status:'planned',studentId:'s'}));
j.sync(0, {lessons});
j.flush();
const rev = j._st().rev;
const samples = [];
for(let i=0;i<101;i++){
  const t=performance.now();
  j.sync(rev,{});
  samples.push(performance.now()-t);
}
samples.sort((a,b)=>a-b);
console.log({rev, idleMedianMs:samples[50],idleP95Ms:samples[95],rssMiB:process.memoryUsage().rss/1048576});
