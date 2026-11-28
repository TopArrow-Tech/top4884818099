'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
class Store {
  constructor(dir) {
    fs.mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(path.join(dir, 'chronoalbum.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS albums(id INTEGER PRIMARY KEY,name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',cover_id INTEGER,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      CREATE TABLE IF NOT EXISTS sources(id INTEGER PRIMARY KEY,path TEXT UNIQUE NOT NULL,real_path TEXT NOT NULL,identity TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'unknown',error TEXT NOT NULL DEFAULT '',scanned TEXT,scan_token TEXT);
      CREATE TABLE IF NOT EXISTS album_sources(album_id INTEGER REFERENCES albums ON DELETE CASCADE,source_id INTEGER REFERENCES sources ON DELETE CASCADE,PRIMARY KEY(album_id,source_id));
      CREATE TABLE IF NOT EXISTS photos(id INTEGER PRIMARY KEY,identity TEXT UNIQUE NOT NULL,name TEXT NOT NULL,name_sort TEXT NOT NULL,ext TEXT NOT NULL,kind TEXT NOT NULL,size INTEGER NOT NULL,mtime REAL NOT NULL,birthtime REAL NOT NULL DEFAULT 0,taken TEXT NOT NULL,time_source TEXT NOT NULL DEFAULT 'modified',width INTEGER,height INTEGER,duration REAL,metadata TEXT NOT NULL DEFAULT '{}',revision TEXT NOT NULL,favorite INTEGER NOT NULL DEFAULT 0,cache_state TEXT NOT NULL DEFAULT 'pending');
      CREATE TABLE IF NOT EXISTS source_photos(source_id INTEGER REFERENCES sources ON DELETE CASCADE,photo_id INTEGER REFERENCES photos ON DELETE CASCADE,relative_path TEXT NOT NULL,seen TEXT NOT NULL,present INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(source_id,photo_id));
      CREATE INDEX IF NOT EXISTS sp_photo ON source_photos(photo_id,source_id,present);
      CREATE INDEX IF NOT EXISTS sp_location ON source_photos(source_id,relative_path);
      CREATE INDEX IF NOT EXISTS photos_time ON photos(taken DESC,id DESC);
      CREATE INDEX IF NOT EXISTS photos_name ON photos(name_sort,id);
      CREATE INDEX IF NOT EXISTS photos_kind_time ON photos(kind,taken DESC,id DESC);
      CREATE INDEX IF NOT EXISTS photos_fav_time ON photos(favorite,taken DESC,id DESC);
      CREATE INDEX IF NOT EXISTS photos_ext ON photos(ext,taken DESC,id DESC);
      CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY,source_id INTEGER REFERENCES sources ON DELETE CASCADE,state TEXT NOT NULL,processed INTEGER NOT NULL DEFAULT 0,errors INTEGER NOT NULL DEFAULT 0,error TEXT NOT NULL DEFAULT '',started TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,finished TEXT);
      CREATE TABLE IF NOT EXISTS caches(photo_id INTEGER PRIMARY KEY REFERENCES photos ON DELETE CASCADE,revision TEXT NOT NULL,bytes INTEGER NOT NULL,accessed INTEGER NOT NULL,engine INTEGER NOT NULL DEFAULT 0);
`);
    this.db.exec('BEGIN');
    try {
    if(!this.db.prepare('PRAGMA table_info(caches)').all().some(c=>c.name==='engine'))this.db.exec('ALTER TABLE caches ADD COLUMN engine INTEGER NOT NULL DEFAULT 0');
    const migrating=!this.db.prepare('PRAGMA table_info(photos)').all().some(c=>c.name==='album_count');
    if(migrating)this.db.exec('ALTER TABLE photos ADD COLUMN album_count INTEGER NOT NULL DEFAULT 0');
    this.db.exec('CREATE TABLE IF NOT EXISTS album_photos(album_id INTEGER REFERENCES albums ON DELETE CASCADE,photo_id INTEGER REFERENCES photos ON DELETE CASCADE,taken TEXT NOT NULL DEFAULT \'\',name_sort TEXT NOT NULL DEFAULT \'\',PRIMARY KEY(album_id,photo_id))');
    const orderMigration=!this.db.prepare('PRAGMA table_info(album_photos)').all().some(c=>c.name==='taken');
    if(orderMigration)this.db.exec("ALTER TABLE album_photos ADD COLUMN taken TEXT NOT NULL DEFAULT ''; ALTER TABLE album_photos ADD COLUMN name_sort TEXT NOT NULL DEFAULT ''; UPDATE album_photos SET taken=(SELECT taken FROM photos WHERE id=photo_id),name_sort=(SELECT name_sort FROM photos WHERE id=photo_id)");
    this.db.exec(fs.readFileSync(path.join(__dirname,'summary.sql'),'utf8'));
    if(migrating)this.db.exec('INSERT OR IGNORE INTO album_photos(album_id,photo_id) SELECT DISTINCT a.album_id,sp.photo_id FROM album_sources a JOIN source_photos sp ON sp.source_id=a.source_id');
    this.db.exec("UPDATE photos SET cache_state='pending' WHERE kind='photo' AND cache_state<>'pending' AND id IN(SELECT photo_id FROM caches WHERE engine<2)");
    this.db.exec('COMMIT');
    } catch(e) { this.db.exec('ROLLBACK'); throw e; }
    this.db.prepare("UPDATE jobs SET state='interrupted',finished=CURRENT_TIMESTAMP WHERE state IN ('queued','running')").run();
    this.stmts = new Map();
  }
  sql(query) { if (!this.stmts.has(query)) { if(this.stmts.size>256)this.stmts.delete(this.stmts.keys().next().value); this.stmts.set(query, this.db.prepare(query)); } return this.stmts.get(query); }
  transaction(fn) { this.db.exec('BEGIN'); try { const r=fn(); this.db.exec('COMMIT'); return r; } catch(e) { this.db.exec('ROLLBACK'); throw e; } }
  settings() { return Object.fromEntries(this.sql('SELECT key,value FROM settings').all().map(r=>[r.key,r.value])); }
  setting({ key, value }) { if(!['language','cacheGB','sidebarWidth'].includes(key)) throw Error('INVALID_SETTING'); this.sql('INSERT OR REPLACE INTO settings VALUES (?,?)').run(key,String(value)); }
  albums() {
    return this.sql(`SELECT a.*,COALESCE(a.cover_id,(SELECT photo_id FROM album_photos WHERE album_id=a.id ORDER BY taken DESC,photo_id DESC LIMIT 1)) display_cover,
      (SELECT count(*) FROM album_sources x WHERE x.album_id=a.id) source_count,
      (SELECT coalesce(sum(n),0) FROM timeline_counts WHERE scope=a.id) media_count,
      (SELECT count(*) FROM album_sources x JOIN sources s ON s.id=x.source_id WHERE x.album_id=a.id AND s.status='offline') offline_count
      FROM albums a ORDER BY a.created DESC,a.id DESC`).all();
  }
  sources({ albumId }={}) { return albumId ? this.sql('SELECT s.* FROM sources s JOIN album_sources a ON a.source_id=s.id WHERE a.album_id=? ORDER BY s.path').all(Number(albumId)) : this.sql('SELECT * FROM sources ORDER BY path').all(); }
  saveAlbum({ id, name, description='', sources=[] }) {
    name=String(name||'').trim(); if(!name || name.length>150 || description.length>4000) throw Error('INVALID_ALBUM');
    return this.transaction(()=>{
      if(id) { if(!this.sql('SELECT id FROM albums WHERE id=?').get(Number(id))) throw Error('NOT_FOUND'); this.sql('UPDATE albums SET name=?,description=? WHERE id=?').run(name,description,Number(id)); }
      else id=Number(this.sql('INSERT INTO albums(name,description) VALUES (?,?)').run(name,description).lastInsertRowid);
      const incoming=new Set(sources.map(Number));
      for(const row of this.sql('SELECT source_id FROM album_sources WHERE album_id=?').all(Number(id)))if(!incoming.has(row.source_id))this.sql('DELETE FROM album_sources WHERE album_id=? AND source_id=?').run(Number(id),row.source_id);
      for(const s of sources) {
        if(!this.sql('SELECT id FROM sources WHERE id=?').get(Number(s))) throw Error('INVALID_SOURCE');
        this.sql('INSERT OR IGNORE INTO album_sources VALUES (?,?)').run(Number(id),Number(s));
      }
      this.sql(`UPDATE albums SET cover_id=NULL WHERE id=? AND cover_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM album_sources a JOIN source_photos p ON p.source_id=a.source_id WHERE a.album_id=albums.id AND p.photo_id=albums.cover_id)`).run(Number(id));
      return Number(id);
    });
  }
  addSource({path: p,realPath,identity=''}) {
    if(!path.isAbsolute(p)) throw Error('INVALID_SOURCE');
    const existing=this.sql('SELECT id FROM sources WHERE real_path=? OR path=?').get(realPath,p); if(existing) return Number(existing.id);
    return Number(this.sql('INSERT INTO sources(path,real_path,identity) VALUES (?,?,?)').run(p,realPath,identity).lastInsertRowid);
  }
  relocateSource({id,path:p,realPath,identity}) { if(!path.isAbsolute(p))throw Error('INVALID_SOURCE');this.sql("UPDATE sources SET path=?,real_path=?,identity=?,status='unknown',error='',scanned=NULL WHERE id=?").run(p,realPath,identity,Number(id)); }
  deleteAlbum({id}) { this.sql('DELETE FROM albums WHERE id=?').run(Number(id)); }
  favorite({id,value}) { this.sql('UPDATE photos SET favorite=? WHERE id=?').run(value?1:0,Number(id)); }
  cover({albumId,id}) {
    if(!this.sql('SELECT 1 FROM album_sources a JOIN source_photos p ON p.source_id=a.source_id WHERE a.album_id=? AND p.photo_id=?').get(Number(albumId),Number(id))) throw Error('NOT_IN_ALBUM');
    this.sql('UPDATE albums SET cover_id=? WHERE id=?').run(Number(id),Number(albumId));
  }
  filter(f={}) {
    const clauses=['p.album_count>0'],args=[];
    if(f.albumId){clauses.push('EXISTS(SELECT 1 FROM album_photos ax WHERE ax.photo_id=p.id AND ax.album_id=?)');args.push(Number(f.albumId));}
    if(f.sourceId){clauses.push('EXISTS(SELECT 1 FROM source_photos sp WHERE sp.photo_id=p.id AND sp.source_id=?)');args.push(Number(f.sourceId));}
    if(f.q) { clauses.push("p.name_sort LIKE ? ESCAPE '\\'"); args.push('%'+String(f.q).toLowerCase().replace(/[\\%_]/g,'\\$&')+'%'); }
    if(f.from) { clauses.push('p.taken>=?'); args.push(String(f.from).slice(0,10)); }
    if(f.to) { clauses.push('p.taken<?'); const d=new Date(String(f.to).slice(0,10)+'T00:00:00Z'); if(!Number.isFinite(+d)) throw Error('INVALID_DATE'); d.setUTCDate(d.getUTCDate()+1); args.push(d.toISOString().slice(0,10)); }
    if(['photo','video'].includes(f.kind)) { clauses.push('p.kind=?'); args.push(f.kind); }
    if(f.ext) { clauses.push('p.ext=?'); args.push(String(f.ext).toLowerCase().replace(/^\./,'')); }
    if(f.favorite) clauses.push('p.favorite=1');
    return {where:clauses.join(' AND '),args};
  }
  query(f={}) {
    const {where,args}=this.filter(f);
    const sort={timeDesc:'p.taken DESC,p.id DESC',timeAsc:'p.taken ASC,p.id ASC',nameAsc:'p.name_sort ASC,p.id ASC',nameDesc:'p.name_sort DESC,p.id DESC'}[f.sort]||'p.taken DESC,p.id DESC';
    const limit=Math.min(200,Math.max(1,Number(f.limit)||120)); const offset=Math.max(0,Number(f.offset)||0);
    let extra='',pageOffset=offset;
    if(f.after && Number.isSafeInteger(Number(f.after.id))) {
      const byName=String(f.sort||'').startsWith('name'),asc=String(f.sort||'').endsWith('Asc'),field=byName?'p.name_sort':'p.taken',value=byName?f.after.name_sort:f.after.taken;
      if(typeof value==='string'){extra=` AND (${field},p.id) ${asc?'>':'<'} (?,?)`;args.push(value,Number(f.after.id));pageOffset=0;}
    }
    if(f.albumId&&!f.q&&!f.sourceId&&!f.kind&&!f.ext&&!f.favorite) {
      const byName=String(f.sort||'').startsWith('name'),asc=String(f.sort||'').endsWith('Asc'),col=byName?'name_sort':'taken',direction=asc?'ASC':'DESC';
      const cond=['album_id=?'],params=[Number(f.albumId)];
      if(f.from){cond.push('taken>=?');params.push(String(f.from).slice(0,10));}
      if(f.to){cond.push('taken<?');const d=new Date(String(f.to).slice(0,10)+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1);params.push(d.toISOString().slice(0,10));}
      let skip=offset;if(f.after&&typeof f.after[col]==='string'){cond.push(`(${col},photo_id) ${asc?'>':'<'} (?,?)`);params.push(f.after[col],Number(f.after.id));skip=0;}
      return this.sql(`SELECT p.* FROM (SELECT photo_id,taken,name_sort FROM album_photos WHERE ${cond.join(' AND ')} ORDER BY ${col} ${direction},photo_id ${direction} LIMIT ? OFFSET ?) ax JOIN photos p ON p.id=ax.photo_id ORDER BY ax.${col} ${direction},ax.photo_id ${direction}`).all(...params,limit,skip);
    }
    const rows=this.sql(`SELECT p.* FROM photos p WHERE ${where}${extra} ORDER BY ${sort} LIMIT ? OFFSET ?`).all(...args,limit,pageOffset);
    return rows;
  }
  summaryFilter(f={}) {
    const clauses=['scope=?','n>0'],args=[Number(f.albumId)||0];
    if(f.from){clauses.push('day>=?');args.push(String(f.from).slice(0,10));}
    if(f.to){clauses.push('day<=?');args.push(String(f.to).slice(0,10));}
    if(['photo','video'].includes(f.kind)){clauses.push('kind=?');args.push(f.kind);}
    if(f.ext){clauses.push('ext=?');args.push(String(f.ext).toLowerCase().replace(/^\./,''));}
    if(f.favorite)clauses.push('favorite=1');
    return {where:clauses.join(' AND '),args};
  }
  count(f={}) { if(!f.q&&!f.sourceId){const {where,args}=this.summaryFilter(f);return Number(this.sql(`SELECT coalesce(sum(n),0) n FROM timeline_counts WHERE ${where}`).get(...args).n);} const {where,args}=this.filter(f); return Number(this.sql(`SELECT count(*) n FROM photos p WHERE ${where}`).get(...args).n); }
  timeline(f={}) { if(!f.q&&!f.sourceId){const {where,args}=this.summaryFilter(f);const n={year:4,month:7,day:10}[f.granularity]||7;return this.sql(`SELECT substr(day,1,${n}) period,sum(n) count FROM timeline_counts WHERE ${where} GROUP BY period ORDER BY period DESC LIMIT 4000`).all(...args);} const {where,args}=this.filter(f); const granularity=['year','month','day'].includes(f.granularity)?f.granularity:'month'; const n={year:4,month:7,day:10}[granularity]; return this.sql(`SELECT substr(p.taken,1,${n}) period,count(*) count FROM photos p WHERE ${where} GROUP BY period ORDER BY period DESC LIMIT 4000`).all(...args); }
  detail({id}) {
    const p=this.sql('SELECT * FROM photos WHERE id=?').get(Number(id)); if(!p) throw Error('NOT_FOUND');
    p.locations=this.sql('SELECT sp.*,s.path,s.real_path,s.status FROM source_photos sp JOIN sources s ON s.id=sp.source_id WHERE sp.photo_id=?').all(Number(id));
    p.albums=this.sql('SELECT DISTINCT a.id,a.name FROM albums a JOIN album_sources ax ON ax.album_id=a.id JOIN source_photos sp ON sp.source_id=ax.source_id WHERE sp.photo_id=?').all(Number(id)); return p;
  }
  upsertPhoto(p,sourceId,relative,token) {
    const keys=['identity','name','name_sort','ext','kind','size','mtime','birthtime','taken','time_source','width','height','duration','metadata','revision'];
    this.sql(`INSERT INTO photos(${keys.join(',')}) VALUES (${keys.map(()=>'?')}) ON CONFLICT(identity) DO UPDATE SET ${keys.slice(1).map(k=>`${k}=excluded.${k}`).join(',')},cache_state=CASE WHEN photos.revision=excluded.revision THEN photos.cache_state ELSE 'pending' END`).run(...keys.map(k=>p[k]??(k==='birthtime'?0:null)));
    const row=this.sql('SELECT id FROM photos WHERE identity=?').get(p.identity);
    this.sql('INSERT INTO source_photos(source_id,photo_id,relative_path,seen,present) VALUES (?,?,?,?,1) ON CONFLICT(source_id,photo_id) DO UPDATE SET relative_path=excluded.relative_path,seen=excluded.seen,present=1').run(sourceId,row.id,relative,token);
    return row.id;
  }
  jobs() { return this.sql('SELECT j.*,s.path FROM jobs j JOIN sources s ON s.id=j.source_id ORDER BY j.id DESC LIMIT 30').all(); }
  stats() { return this.sql(`SELECT (SELECT count(*) FROM albums) albums,(SELECT count(*) FROM sources) sources,(SELECT coalesce(sum(n),0) FROM timeline_counts WHERE scope=0) media,(SELECT bytes FROM cache_usage WHERE id=1) cacheBytes`).get(); }
  close() { this.db.close(); }
}
function fileIdentity(stat, realPath) { return stat.ino && stat.dev ? `${stat.dev}:${stat.ino}` : `path:${realPath}`; }
function revision(stat) { return crypto.createHash('sha256').update(`${stat.size}:${stat.mtimeMs}`).digest('hex').slice(0,20); }
function directoryIdentity(stat,realPath) { return stat.ino && stat.birthtimeMs ? `dir:${stat.ino}:${Math.trunc(Number(stat.birthtimeMs))}` : `dir-path:${realPath}`; }
module.exports={Store,fileIdentity,directoryIdentity,revision};
