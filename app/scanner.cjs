'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const exifr=require('../vendor/exifr/exifr.cjs');
const {fileIdentity,directoryIdentity,revision}=require('./store.cjs');
const PHOTO=new Set('jpg jpeg jpe png webp gif heic heif avif tif tiff bmp ico svg dng cr2 cr3 nef nrw arw srf sr2 raf orf rw2 pef srw raw'.split(' '));
const VIDEO=new Set('mp4 m4v mov mkv avi webm mpg mpeg mts m2ts 3gp wmv flv ogv vob ts'.split(' '));
const tick=()=>new Promise(r=>setImmediate(r));
function localDate(d) { const pad=n=>String(n).padStart(2,'0'); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }
async function movieInfo(file,size) {
  const h=await fs.open(file,'r'); const result={}; let inspected=0;
  async function boxes(start,end,depth=0) {
    let pos=start;
    while(pos+8<=end && inspected++<10000 && depth<5) {
      const b=Buffer.alloc(32); const {bytesRead}=await h.read(b,0,32,pos); if(bytesRead<8) break;
      let len=b.readUInt32BE(0),head=8; const tag=b.toString('ascii',4,8);
      if(len===1) { if(bytesRead<16) break; const big=b.readBigUInt64BE(8); if(big>BigInt(Number.MAX_SAFE_INTEGER)) break; len=Number(big); head=16; }
      if(len===0) len=end-pos;
      if(len<head || pos+len>end) break;
      if(tag==='moov') await boxes(pos+head,pos+len,depth+1);
      if(tag==='mvhd') {
        const buf=Buffer.alloc(Math.min(120,len-head)); await h.read(buf,0,buf.length,pos+head);
        const version=buf[0];
        if(version===0 && buf.length>=20) { const created=buf.readUInt32BE(4),scale=buf.readUInt32BE(12),duration=buf.readUInt32BE(16); if(scale) result.duration=duration/scale; if(created) result.date=new Date((created-2082844800)*1000); }
        if(version===1 && buf.length>=32) { const created=Number(buf.readBigUInt64BE(4)),scale=buf.readUInt32BE(20),duration=Number(buf.readBigUInt64BE(24)); if(scale) result.duration=duration/scale; if(created) result.date=new Date((created-2082844800)*1000); }
      }
      pos+=len;
    }
  }
  try { await boxes(0,size); } finally { await h.close(); }
  return result;
}
async function metadata(file,stat,kind,ext) {
  let m={},taken,source='modified',duration=null;
  try {
    if(kind==='photo' && ext!=='svg') {
      m=await exifr.parse(file,{pick:['DateTimeOriginal','CreateDate','OffsetTimeOriginal','ExifImageWidth','ExifImageHeight','ImageWidth','ImageHeight','Orientation','Make','Model','LensModel','ISO','FNumber','ExposureTime']})||{};
      const date=m.DateTimeOriginal||m.CreateDate;
      if(date instanceof Date && Number.isFinite(+date)) { taken=localDate(date); source='exif'; }
    } else if(['mp4','mov','m4v','3gp'].includes(ext)) {
      const v=await movieInfo(file,stat.size); duration=v.duration??null;
      if(v.date && Number.isFinite(+v.date) && v.date.getUTCFullYear()>1970) { taken=v.date.toISOString().slice(0,19); source='container-utc'; }
    }
  } catch(e) { m.readError=String(e.message).slice(0,200); }
  return {taken:taken||localDate(stat.mtime),time_source:source,width:m.ExifImageWidth||m.ImageWidth||null,height:m.ExifImageHeight||m.ImageHeight||null,duration,metadata:JSON.stringify(m)};
}
class Scanner {
  constructor(store,notify=()=>{}) { this.store=store; this.notify=notify; this.queue=[]; this.running=false; this.cancelled=new Set(); this.current=null; }
  enqueue(sourceIds) {
    for(const id of new Set(sourceIds.map(Number))) {
      if(!this.store.sql('SELECT id FROM sources WHERE id=?').get(id)) continue;
      if(this.queue.some(x=>x.sourceId===id)||this.current?.sourceId===id) continue;
      const job=Number(this.store.sql("INSERT INTO jobs(source_id,state) VALUES (?,'queued')").run(id).lastInsertRowid);
      this.queue.push({sourceId:id,job});
    }
    void this.run(); return this.store.jobs();
  }
  cancel({id}) { this.cancelled.add(Number(id)); }
  async run() {
    if(this.running) return; this.running=true;
    try { while(this.queue.length) { this.current=this.queue.shift(); await this.scan(this.current); this.current=null; } }
    finally { this.running=false; }
  }
  async scan({sourceId,job}) {
    const db=this.store, source=db.sql('SELECT * FROM sources WHERE id=?').get(sourceId); if(!source) return;
    const token=String(job); let processed=0,errors=0,lastNotify=0; let root;const writes=[];const flush=()=>{if(writes.length)db.transaction(()=>{for(const write of writes)write();writes.length=0;});};
    db.sql("UPDATE jobs SET state='running' WHERE id=?").run(job);
    this.notify({type:'scan',job});
    try {
      root=await fs.realpath(source.path); const rootStat=await fs.stat(root,{bigint:true}); if(!rootStat.isDirectory()) throw Error('NOT_DIRECTORY');
      const rootId=directoryIdentity(rootStat,root);
      if(source.identity && source.identity!==rootId) throw Error('SOURCE_IDENTITY_CHANGED');
      db.sql("UPDATE sources SET real_path=?,identity=?,status='online',error='' WHERE id=?").run(root,rootId,sourceId);
      const stack=[root];
      while(stack.length) {
        if(this.cancelled.has(job)) throw Error('CANCELLED');
        const dir=stack.pop(); let handle;
        try { handle=await fs.opendir(dir); } catch(e) { errors++; continue; }
        try {
          for await(const entry of handle) {
            if(this.cancelled.has(job)) throw Error('CANCELLED');
            const file=path.join(dir,entry.name);
            if(entry.isSymbolicLink()) continue;
            if(entry.isDirectory()) { stack.push(file); continue; }
            if(!entry.isFile()) continue;
            const ext=path.extname(entry.name).slice(1).toLowerCase(); const kind=PHOTO.has(ext)?'photo':VIDEO.has(ext)?'video':null; if(!kind) continue;
            try {
              const stat=await fs.stat(file),identityStat=Number.isSafeInteger(stat.ino)?stat:await fs.stat(file,{bigint:true}); const identity=fileIdentity(identityStat,file),rev=revision(stat);
              let old=db.sql('SELECT * FROM photos WHERE identity=?').get(identity);
              if(!old) {
                const previous=db.sql('SELECT p.* FROM photos p JOIN source_photos sp ON sp.photo_id=p.id WHERE sp.source_id=? AND sp.relative_path=?').get(sourceId,path.relative(root,file));
                if(previous && previous.birthtime===stat.birthtimeMs && previous.identity.split(':').at(-1)===String(identityStat.ino) && previous.revision===rev) {
                  db.sql('UPDATE photos SET identity=? WHERE id=?').run(identity,previous.id);old=previous;
                }
              }
              if(old && old.revision===rev) {
                const existing=old;writes.push(()=>db.sql('INSERT INTO source_photos(source_id,photo_id,relative_path,seen,present) VALUES (?,?,?,?,1) ON CONFLICT(source_id,photo_id) DO UPDATE SET relative_path=excluded.relative_path,seen=excluded.seen,present=1').run(sourceId,existing.id,path.relative(root,file),token));
                if(old.name!==entry.name) db.sql('UPDATE photos SET name=?,name_sort=? WHERE id=?').run(entry.name,entry.name.toLowerCase(),old.id);
              } else {
                const meta=await metadata(file,stat,kind,ext);
                writes.push(()=>db.upsertPhoto({identity,name:entry.name,name_sort:entry.name.toLowerCase(),ext,kind,size:stat.size,mtime:stat.mtimeMs,birthtime:stat.birthtimeMs,revision:rev,...meta},sourceId,path.relative(root,file),token));
              }
              processed++;if(writes.length>=200)flush();
            } catch(e) { errors++; }
            if(Date.now()-lastNotify>500) {
              flush();db.sql('UPDATE jobs SET processed=?,errors=? WHERE id=?').run(processed,errors,job);
              this.notify({type:'scan',job,processed,errors}); lastNotify=Date.now(); await tick();
            }
          }
        } catch(e) { if(e.message==='CANCELLED') throw e; errors++; }
        await tick();
      }
      flush();
      // A partial traversal must never invalidate the last successful index.
      if(!errors) db.sql('UPDATE source_photos SET present=0 WHERE source_id=? AND seen<>?').run(sourceId,token);
      db.sql("UPDATE sources SET status='online',error=?,scanned=CURRENT_TIMESTAMP,scan_token=? WHERE id=?").run(errors?'PARTIAL_SCAN':'',token,sourceId);
      db.sql("UPDATE jobs SET state=?,processed=?,errors=?,finished=CURRENT_TIMESTAMP WHERE id=?").run(errors?'partial':'done',processed,errors,job);
    } catch(e) {
      flush();const cancelled=e.message==='CANCELLED';
      if(!cancelled) db.sql("UPDATE sources SET status='offline',error=? WHERE id=?").run(String(e.message).slice(0,300),sourceId);
      db.sql('UPDATE jobs SET state=?,processed=?,errors=?,error=?,finished=CURRENT_TIMESTAMP WHERE id=?').run(cancelled?'cancelled':'failed',processed,errors,String(e.message).slice(0,300),job);
    } finally { this.cancelled.delete(job); this.notify({type:'scan',job,finished:true}); }
  }
}
module.exports={Scanner,PHOTO,VIDEO,metadata,movieInfo};
