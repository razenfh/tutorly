'use strict';
const fs = require('node:fs');
const path = require('node:path');

function parse(text) {
  return JSON.parse(text, (key, v) => {
    if (['constructor', '__proto__', 'prototype'].includes(key)) throw new SyntaxError('invalid key');
    return v;
  });
}
function read(file, validate) {
  try {
    const value = parse(fs.readFileSync(file, 'utf8'));
    if (!value || !validate(value)) throw Error('invalid data');
    return value;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}
// Acknowledgement follows fsync and rename. Never treat a corrupt database as empty.
function write(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive:true, mode:0o700 });
  const tmp = file + '.tmp';
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(data)); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
  if (process.platform !== 'win32') {
    const d = fs.openSync(dir, 'r');
    try { fs.fsyncSync(d); } finally { fs.closeSync(d); }
  }
}
function backup(file) {
  try { fs.copyFileSync(file, file + '.v1.bak', fs.constants.COPYFILE_EXCL); }
  catch (e) { if (e.code !== 'EEXIST') throw e; }
}
module.exports = { parse, read, write, backup };
