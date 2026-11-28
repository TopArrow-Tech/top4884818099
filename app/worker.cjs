'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const {Store}=require('./store.cjs');
const {Scanner}=require('./scanner.cjs');
const {CACHE_ENGINE,cacheFiles}=require('./cache-files.cjs');
const fs=require('node:fs/promises');
const path=require('node:path');
const store=new Store(workerData.dir);
const scanner=new Scanner(store,event=>parentPort.postMessage({event}));
const methods={
  relocateSource:a=>store.relocateSource(a),
  albums:()=>store.albums(), sources:a=>store.sources(a), saveAlbum:a=>store.saveAlbum(a), addSource:a=>store.addSource(a),deleteAlbum:a=>store.deleteAlbum(a),favorite:a=>store.favorite(a),cover:a=>store.cover(a),query:a=>store.query(a),count:a=>store.count(a),timeline:a=>store.timeline(a),detail:a=>store.detail(a),settings:()=>store.settings(),setting:a=>store.setting(a),stats:()=>store.stats(),jobs:()=>store.jobs(),scan:a=>scanner.enqueue(a.ids),cancel:a=>scanner.cancel(a),
  cacheInfo:({id})=>store.sql('SELECT * FROM caches WHERE photo_id=?').get(id)||null,
  photoMetadata:({id,width,height})=>store.sql('UPDATE photos SET width=?,height=? WHERE id=?').run(width,height,id),
  videoMetadata:({id,width,height,duration})=>store.sql('UPDATE photos SET width=?,height=?,duration=coalesce(?,duration) WHERE id=?').run(width,height,duration,id),
  pending:()=>store.sql("SELECT p.id,p.revision FROM photos p WHERE p.album_count>0 AND p.cache_state='pending' AND EXISTS(SELECT 1 FROM source_photos sp JOIN album_sources ax ON ax.source_id=sp.source_id JOIN sources s ON s.id=sp.source_id WHERE sp.photo_id=p.id AND sp.present=1 AND s.status='online') LIMIT 4").all(),
  cacheSaved:async({id,revision,bytes,engine=CACHE_ENGINE})=>{
    const old=store.sql('SELECT revision,engine FROM caches WHERE photo_id=?').get(id);
    if(old&&(old.revision!==revision||old.engine!==engine))for(const file of Object.values(cacheFiles(workerData.dir,{id,revision:old.revision,engine:old.engine})))await fs.unlink(file).catch(()=>{});
    store.sql('INSERT INTO caches(photo_id,revision,bytes,accessed,engine) VALUES (?,?,?,?,?) ON CONFLICT(photo_id) DO UPDATE SET revision=excluded.revision,bytes=excluded.bytes,accessed=excluded.accessed,engine=excluded.engine').run(id,revision,bytes,Date.now(),engine);
    store.sql("UPDATE photos SET cache_state='ready' WHERE id=? AND revision=?").run(id,revision);
  },
  cacheFailed:({id,revision,retry=false})=>store.sql('UPDATE photos SET cache_state=? WHERE id=? AND revision=?').run(retry?'pending':'unsupported',id,revision),
  touch:({id})=>store.sql('UPDATE caches SET accessed=? WHERE photo_id=?').run(Date.now(),id),
  async trimCache({all=false,keepId=0}={}) {
    const limit=Number(store.settings().cacheGB||4)*1024**3;
    let total=store.stats().cacheBytes;
    let removed=0;
    if(!all&&total<=limit)return {removed,bytes:total};
    while(all||total>limit) {
      const rows=store.sql(`SELECT c.* FROM caches c WHERE ${all?'1':"NOT EXISTS(SELECT 1 FROM source_photos sp JOIN sources s ON s.id=sp.source_id WHERE sp.photo_id=c.photo_id AND s.status<>'online')"} AND c.photo_id<>? ORDER BY accessed LIMIT 128`).all(all?0:keepId);
      if(!rows.length)break;
      for(const r of rows) {
        if(!all&&total<=limit)break;
        for(const file of Object.values(cacheFiles(workerData.dir,{id:r.photo_id,revision:r.revision,engine:r.engine})))await fs.unlink(file).catch(()=>{});
        store.sql('DELETE FROM caches WHERE photo_id=?').run(r.photo_id);
        store.sql("UPDATE photos SET cache_state='evicted' WHERE id=?").run(r.photo_id);
        total-=r.bytes;removed++;
      }
    }
    return {removed,bytes:total};
  }
};
let requestChain=Promise.resolve();
parentPort.on('message',message=>{requestChain=requestChain.then(async()=>{const {id,method,args={}}=message;
  try { if(!Object.hasOwn(methods,method)) throw Error('INVALID_METHOD'); const result=await methods[method](args); parentPort.postMessage({id,result:result??null}); }
  catch(e) { parentPort.postMessage({id,error:e.message}); }
});});
parentPort.postMessage({ready:true});
