const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, Menu, safeStorage, Notification } = require('electron');
const path = require('path');
const fs = require('fs');

// Папка с данными: ~/.config/tutorly (Linux), %APPDATA%\tutorly (Windows).
// Раньше программа называлась иначе и хранила данные в папке zhurnal-repetitora: при первом
// запуске её содержимое переносится сюда. Если перенести не вышло, остаёмся на старой папке.
const dataDirNew = path.join(app.getPath('appData'), 'tutorly');
const dataDirOld = path.join(app.getPath('appData'), 'zhurnal-repetitora');
try { if (!fs.existsSync(dataDirNew) && fs.existsSync(dataDirOld)) fs.renameSync(dataDirOld, dataDirNew); } catch (e) { /* остаёмся на старой папке */ }
app.setPath('userData', !fs.existsSync(dataDirNew) && fs.existsSync(dataDirOld) ? dataDirOld : dataDirNew);
const dataFile = () => path.join(app.getPath('userData'), 'journal.json');
let win = null;

const safeName = (n) => String(n).replace(/[\\/:*?"<>|]/g, '').trim() || 'file';

const guard=require('./desktop/guard');
const files=require('./desktop/files').files(dataFile(),safeStorage);
const trusted=require('node:url').pathToFileURL(path.join(__dirname,'renderer','index.html')).href;
function allowed(e){
  return !!win && e.sender===win.webContents && e.senderFrame===win.webContents.mainFrame && e.senderFrame?.url===trusted;
}
const handle=(name,fn)=>ipcMain.handle(name,(e,...args)=>{
  guard.check(allowed(e));
  if(name.startsWith("file:")||name.startsWith("backup:"))guard.text(args.at(-1)||"",128);
  return fn(e,...args);
});
const onSync=(name,fn)=>ipcMain.on(name,(e,...args)=>{
  if(!allowed(e)){e.returnValue=false;return}
  fn(e,...args);
});
handle('notify',(_,body)=>{
  guard.text(body,200);
  if(Notification.isSupported())new Notification({title:'Tutorly',body,silent:true}).show();
});
// ---------- доски: отдельный файл на урок ----------
const boardsDir = () => path.join(app.getPath('userData'), 'boards');
const okId = guard.id;
const boardFile = (id) => path.join(boardsDir(), id + '.json');
async function readBoard(id) {
  guard.check(okId(id));
  try {
    const text = await fs.promises.readFile(boardFile(id), 'utf8');
    return guard.board(guard.parse(text));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
handle('board:load', async (e, id) => {
  await files.drain();
  return { data: await readBoard(id) };
});
handle('board:save', (e, id, text) => {
  if (!okId(id)) throw new Error('bad id');
  return files.board(boardFile(id),text);
});
onSync('board:saveSync', (e, id, text) => {
  try { e.returnValue=okId(id)&&files.board(boardFile(id),text,true); } catch (err) { e.returnValue = false; }
});
handle('file:savePng', async (e, name, dataUrl, label) => {
  guard.text(name,255);
  guard.check(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/.test(guard.text(dataUrl,64*1024*1024)));
  const r = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), safeName(name)),
    filters: [{ name: String(label || 'PNG'), extensions: ['png'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false };
  guard.check(path.extname(r.filePath).toLowerCase()==='.png');
  await fs.promises.writeFile(r.filePath, Buffer.from(String(dataUrl).replace(/^data:image\/png;base64,/, ''), 'base64'));
  return { ok: true };
});

handle('data:load', async () => ({ path: dataFile(), data: await files.load() }));
handle('data:save', (e, text) => files.data(text));
onSync('data:saveSync', (e, text) => {
  try { e.returnValue=files.data(text,true); } catch (err) { e.returnValue = false; }
});
handle('copy', (e, text) => { clipboard.writeText(guard.text(text,1000000)); return true; });
// Картинка из системного буфера (скриншот, «Копировать изображение»): data-URL в PNG или null, если там не картинка
handle('clipboard:image', () => {
  try {
    const img = clipboard.readImage();
    const {width,height}=img.getSize();return img.isEmpty()||width*height>25000000?null:img.toDataURL();
  } catch (err) { return null; }
});
handle('dir:show', () => shell.openPath(app.getPath('userData')));
// Открыть ссылку во внешней программе: разрешены только адреса обратной связи, ничего другого
handle('open:external', async (e, url) => {
  if(!guard.external(url))return false;
  try { await shell.openExternal(url); return true; } catch (err) { return false; }
});

// Вход через Google: адрес страницы собирает главный процесс, окно получает только одноразовый код (см. desktop/google.js)
const SERVER='https://tutorly.bosko.dev';
let google=null;
handle('google:login',async(_,server,lang,done)=>{
  guard.check(server===SERVER);
  google?.cancel();
  const run=google=require('./desktop/google').login({server:SERVER,lang:guard.text(lang,8),done:guard.text(done,500),open:url=>shell.openExternal(url)});
  try{
    const grant=await run.result;
    if(win){if(win.isMinimized())win.restore();win.focus()}
    return grant;
  }catch(e){return {error:e.code||'failed'}}
  finally{if(google===run)google=null}
});
handle('google:cancel',()=>{google?.cancel()});

handle('file:saveHtml', async (e, name, html, label) => {
  guard.text(name,255);guard.text(html,8*1024*1024);
  const r = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), safeName(name)),
    filters: [{ name: String(label || 'HTML'), extensions: ['html'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false };
  guard.check(path.extname(r.filePath).toLowerCase()==='.html');
  await fs.promises.writeFile(r.filePath,"<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none';style-src 'unsafe-inline';base-uri 'none';form-action 'none'\">"+guard.text(html,8*1024*1024));
  return { ok: true, path: r.filePath };
});

handle('data:archive',async(_,text)=>{
  const data=guard.journal(text);
  delete data.acct;
  await files.drain();
  const dir=path.join(app.getPath('userData'),'archive-'+Date.now());
  await fs.promises.mkdir(dir,{mode:0o700});
  await fs.promises.writeFile(path.join(dir,'journal.json'),JSON.stringify(data),{mode:0o600});
  return true;
});
handle('backup:export', async (e, text, label) => {
  const day = new Date().toISOString().slice(0, 10);
  const obj=guard.journal(text);
  delete obj.acct;delete obj.sync;
  await files.drain();
  const ids=new Set([...Object.keys(obj.lessons||{}),...Object.keys(obj.homework||{}).map(id=>'h_'+id)]);
  obj.boards={};
  for(const id of ids){
    const data=await readBoard(id);
    if(data)obj.boards[id]=data;
  }
  text=guard.text(JSON.stringify(obj),128*1024*1024);
  const r = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), `tutorly-backup-${day}.json`),
    filters: [{ name: String(label || 'JSON'), extensions: ['json'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false };
  guard.check(path.extname(r.filePath).toLowerCase()==='.json');
  await fs.promises.writeFile(r.filePath,text,{mode:0o600});
  return { ok: true };
});

handle('backup:import', async (e, label) => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [{ name: String(label || 'JSON'), extensions: ['json'] }],
  });
  if (r.canceled || !r.filePaths.length) return { ok: false };
  try {
    const source=r.filePaths[0],stat=await fs.promises.stat(source);
    if(path.extname(source).toLowerCase()!=='.json'||!stat.isFile()||stat.size>128*1024*1024)return {error:'notBackup'};
    const data=guard.journal(await fs.promises.readFile(source,'utf8'),true);
    await files.drain();
    const backup=path.join(app.getPath('userData'),'restore-'+Date.now());
    await fs.promises.mkdir(backup,{mode:0o700});
    if(fs.existsSync(dataFile()))await fs.promises.copyFile(dataFile(),path.join(backup,'journal.json'));
    if(fs.existsSync(boardsDir()))await fs.promises.cp(boardsDir(),path.join(backup,'boards'),{recursive:true});
    for(const [id,b] of Object.entries(data.boards||{}))await files.board(boardFile(id),JSON.stringify(b));
    delete data.boards;
    return { ok: true, data };
  } catch (err) {
    return { error: 'readFail' };
  }
});

function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 820, minWidth: 360, minHeight: 520,
    title: 'Tutorly',
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    backgroundColor: '#000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // Compatibility with deployed servers that recognize opaque file origins only as "null".
  const contents = win.webContents;
  contents.session.webRequest.onBeforeSendHeaders((details, respond) => {
    const headers = require('./desktop/board-origin').normalize(details, contents, trusted);
    respond(headers ? { requestHeaders: headers } : {});
  });
  win.webContents.session.setPermissionRequestHandler((_,__,respond)=>respond(false));
  win.webContents.on('will-attach-webview',ev=>ev.preventDefault());
  win.webContents.on('will-redirect',ev=>ev.preventDefault());
  require('./desktop/updater').configure(app,win,handle,files);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (ev) => ev.preventDefault());
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
