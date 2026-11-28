'use strict';
if(!process.versions.electron)throw new Error('ChronoAlbum requires the Electron runtime provided by TopArrow.');
const {app,BrowserWindow,ipcMain,dialog,protocol,net,nativeImage,shell,Menu,nativeTheme,clipboard}=require('electron');
const {CACHE_ENGINE,cacheFiles}=require('./app/cache-files.cjs');
const exifr=require('./vendor/exifr/exifr.cjs');
const {Worker}=require('node:worker_threads');
const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {fileIdentity,directoryIdentity,revision}=require('./app/store.cjs');
// Electron main process: native window, folder dialogs and sandboxed renderer.
nativeTheme.themeSource='light';
const labels=require('./lang/strings.js');
const {mediaMenuItems}=require('./app/context-menu.cjs');
const dir=process.env.TOPARROW_DATA_DIR;
if(!dir || !path.isAbsolute(dir)) { dialog.showErrorBox('ChronoAlbum','TOPARROW_DATA_DIR is required. Please open this app through TopArrow.'); app.exit(1); }
else {
  app.setPath('userData',path.join(dir,'electron'));
  app.setPath('sessionData',path.join(dir,'electron','session'));
  app.setAppLogsPath(path.join(dir,'logs'));
  app.setPath('crashDumps',path.join(dir,'crashes'));
}
protocol.registerSchemesAsPrivileged([{scheme:'chrono',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,corsEnabled:true}}]);
let decoder,decoderChain=Promise.resolve();
let win,worker,serial=0,stopping=false;
const locked=app.requestSingleInstanceLock();if(!locked)app.quit();
app.on('second-instance',()=>{if(win&&!win.isDestroyed()){if(win.isMinimized())win.restore();win.focus();}});
const pending=new Map(),thumbs=new Map(); let thumbnailActive=0; const thumbnailQueue=[];
function rpc(method,args={}) {
  if(stopping || !worker) return Promise.reject(Error('APP_CLOSING'));
  return new Promise((resolve,reject)=>{ const id=++serial; const timer=setTimeout(()=>{pending.delete(id);reject(Error('REQUEST_TIMEOUT'));},180000); pending.set(id,{resolve,reject,timer}); worker.postMessage({id,method,args}); });
}
async function resolveOriginal(id) {
  const p=await rpc('detail',{id});
  for(const loc of p.locations.sort((a,b)=>(b.status==='online')-(a.status==='online'))) {
    if(!loc.present) continue;
    try {
      const root=await fs.realpath(loc.path),rootStat=await fs.stat(root,{bigint:true});
      const selected=(await rpc('sources')).find(s=>s.id===loc.source_id);
      if(selected?.identity && directoryIdentity(rootStat,root)!==selected.identity) continue;
      const file=await fs.realpath(path.join(root,loc.relative_path));
      const rel=path.relative(root,file); if(rel.startsWith('..'+path.sep)||rel==='..'||path.isAbsolute(rel)) continue;
      const stat=await fs.stat(file),identityStat=Number.isSafeInteger(stat.ino)?stat:await fs.stat(file,{bigint:true}); if(!stat.isFile())continue;
      if(fileIdentity(identityStat,file)!==p.identity && !(stat.birthtimeMs===p.birthtime && p.identity.split(':').at(-1)===String(identityStat.ino)))continue;
      if(revision(stat)!==p.revision)continue;
      return {file,p};
    } catch(e) { /* Try the next alias, including an independently mounted source. */ }
  }
  throw Error('SOURCE_OFFLINE');
}
async function makeThumb(id,background=false) {
  const p=await rpc('detail',{id}),stored=await rpc('cacheInfo',{id});
  const current=cacheFiles(dir,{id:p.id,revision:p.revision}),previous=stored&&stored.revision===p.revision?cacheFiles(dir,{id:p.id,revision:p.revision,engine:stored.engine}):null;
  if(previous&&(stored.engine>=CACHE_ENGINE||p.kind==='video')) {
    try{await Promise.all([fs.access(previous.thumb),fs.access(previous.preview)]);void rpc('touch',{id}).catch(()=>{});return previous.thumb;}catch(e){}
  }
  if(background){const stats=await rpc('stats'),settings=await rpc('settings');if(stats.cacheBytes>=Number(settings.cacheGB||4)*1024**3)return null;}
  if(thumbs.has(id))return thumbs.get(id);
  if(thumbnailQueue.length>=64)throw Error('THUMBNAIL_BUSY');
  const task=new Promise((resolve,reject)=>{thumbnailQueue.push({id,p,dest:current.thumb,resolve,reject});drainThumbs();});
  thumbs.set(id,task);
  try{return await task;}catch(e){
    // Keep last-known previews when an external drive is temporarily unavailable.
    if(previous&&(e.message==='SOURCE_OFFLINE'||stored.engine>=CACHE_ENGINE)){try{await fs.access(previous.thumb);return previous.thumb;}catch(missing){}}
    throw e;
  }finally{thumbs.delete(id);}
}
async function decodeMedia(id,kind) {
  const task=decoderChain.then(async()=>{
    if(!decoder||decoder.isDestroyed()){
      decoder=new BrowserWindow({show:false,width:400,height:300,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
      decoder.webContents.setWindowOpenHandler(()=>({action:'deny'}));
      await decoder.loadFile(path.join(__dirname,'ui','decode.html'));
    }
    const method=kind==='video'?'captureVideo':'captureImage';
    const result=await decoder.webContents.executeJavaScript(`window.${method}(${Number(id)})`);
    await rpc(kind==='video'?'videoMetadata':'photoMetadata',{id,width:result.width,height:result.height,duration:result.duration??null});
    return nativeImage.createFromDataURL(result.data);
  });
  decoderChain=task.catch(()=>{});return task;
}
async function imageThumbnail(id,file){
  try{return await decodeMedia(id,'photo');}catch(error){
    // Embedded previews and direct decoders return pixels, never a system file icon.
    try{const embedded=await exifr.thumbnail(file);if(embedded){const image=nativeImage.createFromBuffer(Buffer.from(embedded));if(!image.isEmpty())return image;}}catch(e){}
    const image=nativeImage.createFromPath(file);if(!image.isEmpty()){const size=image.getSize(),factor=Math.min(1,1400/size.width,1400/size.height);return image.resize({width:Math.max(1,Math.round(size.width*factor)),height:Math.max(1,Math.round(size.height*factor))});}
    throw error;
  }
}
function drainThumbs() {
  while(thumbnailActive<2 && thumbnailQueue.length) {
    const task=thumbnailQueue.shift(); thumbnailActive++;
    (async()=>{
      try {
        const {file}=await resolveOriginal(task.id);
        const preview=await Promise.race([task.p.kind==='video'?decodeMedia(task.id,'video'):imageThumbnail(task.id,file),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('DECODE_TIMEOUT')),35000);timer.unref();})]);
        if(preview.isEmpty()) throw Error('UNSUPPORTED_FORMAT');
        const full=preview.toJPEG(82), small=preview.resize({width:Math.min(440,preview.getSize().width)}).toJPEG(76);
        await fs.mkdir(path.dirname(task.dest),{recursive:true});
        await fs.writeFile(task.dest+'.tmp',small); await fs.rename(task.dest+'.tmp',task.dest);
        await fs.writeFile(task.dest.replace('.jpg','.preview.jpg')+'.tmp',full); await fs.rename(task.dest.replace('.jpg','.preview.jpg')+'.tmp',task.dest.replace('.jpg','.preview.jpg'));
        await rpc('cacheSaved',{id:task.id,revision:task.p.revision,bytes:small.length+full.length,engine:CACHE_ENGINE});
        await rpc('trimCache',{keepId:task.id}); task.resolve(task.dest);
      } catch(e) { await rpc('cacheFailed',{id:task.id,revision:task.p.revision,retry:e.message==='SOURCE_OFFLINE'}).catch(()=>{}); task.reject(e); }
      finally { thumbnailActive--; drainThumbs(); }
    })();
  }
}
async function mediaResponse(request) {
  try {
    const u=new URL(request.url),parts=u.pathname.split('/').filter(Boolean),id=Number(parts[0]);
    if(!Number.isSafeInteger(id)||id<1||!['thumb','preview','original'].includes(u.hostname)) return new Response(null,{status:404});
    let file;
    if(u.hostname==='original') file=(await resolveOriginal(id)).file;
    else {
      file=await makeThumb(id);if(u.hostname==='preview')file=file.replace(/\.jpg$/,'.preview.jpg');
      void rpc('touch',{id}).catch(()=>{});
    }
    // Forward Range headers for seekable large video playback.
    const result=await net.fetch(pathToFileURL(file).href,{method:request.method,headers:request.headers});
    const headers=new Headers(result.headers);headers.set('Access-Control-Allow-Origin','*');headers.set('Cache-Control','no-store');
    return new Response(result.body,{status:result.status,statusText:result.statusText,headers});
  } catch(e) { return new Response(null,{status:404}); }
}
async function start() {
  await fs.mkdir(dir,{recursive:true});
  worker=new Worker(path.join(__dirname,'app','worker.cjs'),{workerData:{dir}});
  worker.on('message',msg=>{
    if(msg.event) { if(win&&!win.isDestroyed()) win.webContents.send('event',msg.event); return; }
    const p=pending.get(msg.id); if(!p) return; clearTimeout(p.timer); pending.delete(msg.id); msg.error?p.reject(Error(msg.error)):p.resolve(msg.result);
  });
  worker.on('error',e=>{for(const p of pending.values()){clearTimeout(p.timer);p.reject(e);}pending.clear();dialog.showErrorBox('ChronoAlbum',e.message);});
  protocol.handle('chrono',mediaResponse);
  const allowed=new Set(['albums','sources','saveAlbum','deleteAlbum','favorite','cover','query','count','timeline','detail','settings','setting','stats','jobs','scan','cancel','trimCache']);
  ipcMain.handle('api',async(event,method,args={})=>{
    if(event.sender!==win?.webContents || event.senderFrame!==win.webContents.mainFrame) throw Error('FORBIDDEN');
    if(method==='pickSources') {
      const result=await dialog.showOpenDialog(win,{properties:['openDirectory','multiSelections'],title:args.language==='en'?'Choose media folders':'选择照片与视频文件夹'});
      const ids=[];
      for(const p of result.filePaths) { const realPath=await fs.realpath(p),stat=await fs.stat(realPath,{bigint:true}); if(!stat.isDirectory()) continue; ids.push(await rpc('addSource',{path:p,realPath,identity:directoryIdentity(stat,realPath)})); }
      return ids;
    }
    if(method==='relocateSource') {
      const result=await dialog.showOpenDialog(win,{properties:['openDirectory'],title:args.language==='en'?'Locate source folder':'重新定位来源文件夹'});
      if(result.canceled||!result.filePaths[0])return false;
      const p=result.filePaths[0],realPath=await fs.realpath(p),stat=await fs.stat(realPath);
      const answer=await dialog.showMessageBox(win,{type:'question',message:args.language==='en'?'Use this folder as the new location? Existing indexes and caches will be retained.':'将此文件夹设为来源的新位置？已有索引和缓存会保留。',detail:p,buttons:args.language==='en'?['Cancel','Confirm']:['取消','确认'],defaultId:0,cancelId:0});
      if(answer.response!==1)return false;
      await rpc('relocateSource',{id:Number(args.id),path:p,realPath,identity:directoryIdentity(stat,realPath)});
      await rpc('scan',{ids:[Number(args.id)]});return true;
    }
    if(method==='mediaMenu') {
      const photo=await rpc('detail',{id:Number(args.id)}),text=labels[args.language==='en'?'en':'zh'];
      return mediaMenuItems(text,photo,{albumId:args.albumId,viewer:!!args.viewer});
    }
    if(method==='copyPath') {
      const photo=await rpc('detail',{id:Number(args.id)});let file;
      try{file=(await resolveOriginal(photo.id)).file;}catch(e){const loc=photo.locations[0];if(!loc)throw Error('SOURCE_OFFLINE');file=path.resolve(loc.path,loc.relative_path);}
      clipboard.writeText(file);return true;
    }
    if(method==='openOriginal') { const {file}=await resolveOriginal(Number(args.id)); const err=await shell.openPath(file); if(err) throw Error(err); return true; }
    if(method==='reveal') { shell.showItemInFolder((await resolveOriginal(Number(args.id))).file); return true; }
    if(method==='version') return app.getVersion();
    if(!allowed.has(method)) throw Error('INVALID_METHOD');
    if(method==='setting'&&args.key==='cacheGB') { const n=Number(args.value); if(!Number.isFinite(n)||n<0.1||n>1024) throw Error('INVALID_SETTING'); }
    if(method==='setting'&&args.key==='sidebarWidth'&&args.value!==''){const n=Number(args.value);if(!Number.isInteger(n)||n<180||n>360)throw Error('INVALID_SETTING');}
    return rpc(method,args);
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'ChronoAlbum',submenu:[{role:'about'},{type:'separator'},{role:'quit'}]},{role:'editMenu'},{role:'viewMenu'},{role:'windowMenu'}]));
  win=new BrowserWindow({width:1420,height:940,minWidth:1000,minHeight:680,backgroundColor:'#f6f8fc',title:'拾年 ChronoAlbum',icon:path.join(__dirname,'icon.png'),webPreferences:{preload:path.join(__dirname,'app','preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
  win.on('closed',()=>{if(decoder&&!decoder.isDestroyed())decoder.destroy();app.quit();});
  await win.loadFile(path.join(__dirname,'ui','index.html'));
  const settings=await rpc('settings');
  if(!settings.language) await rpc('setting',{key:'language',value:app.getLocale().startsWith('zh')?'zh':'en'});
  // Periodically refresh availability and incrementally scan; jobs are deduplicated.
  const refresh=async()=>{const sources=await rpc('sources');const bound=new Set();for(const a of await rpc('albums'))for(const s of await rpc('sources',{albumId:a.id}))bound.add(s.id);await rpc('scan',{ids:sources.filter(s=>bound.has(s.id)).map(s=>s.id)});};
  setTimeout(()=>void refresh().catch(()=>{}),1800).unref();
  setInterval(()=>void refresh().catch(()=>{}),5*60*1000).unref();
  setInterval(async()=>{if(thumbnailActive||thumbnailQueue.length)return;try{for(const p of await rpc('pending'))void makeThumb(p.id,true).catch(()=>{});}catch(e){}},1500).unref();
  if(process.env.CHRONO_UI_TEST==='1') {
    setTimeout(async()=>{try{await require('./scripts/ui-smoke.cjs')({win,rpc,dir});}catch(e){console.error('CHRONO_UI_TEST FAIL',e);process.exitCode=1;}finally{app.quit();}},1200);
  }
  if(process.env.CHRONO_SMOKE==='1') {
    setTimeout(async()=>{try{const result=await win.webContents.executeJavaScript(`({title:document.title,bridge:typeof window.chrono?.call,body:document.body.innerText.slice(0,2000)})`);console.log('CHRONO_SMOKE',JSON.stringify(result));if(process.env.CHRONO_SCREENSHOT)await fs.writeFile(process.env.CHRONO_SCREENSHOT,(await win.webContents.capturePage()).toPNG());}finally{app.quit();}},3500);
  }
}
if(locked)app.whenReady().then(start).catch(e=>{dialog.showErrorBox('ChronoAlbum',e.message);app.quit();});
app.on('window-all-closed',()=>app.quit());
app.on('before-quit',()=>{stopping=true;if(decoder&&!decoder.isDestroyed())decoder.destroy();if(worker)void worker.terminate();});
