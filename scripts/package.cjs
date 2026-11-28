'use strict';
// Build a runtime-free market ZIP from an explicit allowlist. User data is never included.
const fs=require('node:fs');const path=require('node:path');const zlib=require('node:zlib');
const root=path.join(__dirname,'..'),pkg=require('../package.json'),version=pkg.version;
const manifest=require('../manifest.json');
// TopArrow classifies Electron projects by their actual package dependency declaration.
const electron=pkg.dependencies?.electron||pkg.devDependencies?.electron||pkg.optionalDependencies?.electron;
if(manifest.runtime?.type!=='electron'||!electron)throw Error('Electron application requires matching manifest.runtime.type and an electron dependency in package.json.');
if(!fs.existsSync(path.join(root,manifest.entry.main,'package.json'))||!fs.existsSync(path.join(root,pkg.main)))throw Error('Electron application root or main process entry is missing.');
const table=Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=(n&1)?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
const crc=b=>{let c=0xffffffff;for(const x of b)c=table[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0;};
const files=[];function walk(rel){const p=path.join(root,rel);if(fs.statSync(p).isDirectory())for(const name of fs.readdirSync(p).sort())walk(path.join(rel,name));else files.push(rel);}
for(const rel of ['main.js','app','assets','ui','lang','vendor','icon.png','manifest.json','package.json','README.md'])walk(rel);
const locals=[],central=[];let offset=0;
for(const rel of files){const name=Buffer.from(rel.split(path.sep).join('/'),'utf8'),raw=fs.readFileSync(path.join(root,rel)),data=zlib.deflateRawSync(raw),checksum=crc(raw);const h=Buffer.alloc(30);h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(0x800,6);h.writeUInt16LE(8,8);h.writeUInt16LE(0x5821,12);h.writeUInt32LE(checksum,14);h.writeUInt32LE(data.length,18);h.writeUInt32LE(raw.length,22);h.writeUInt16LE(name.length,26);locals.push(h,name,data);const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0x800,8);c.writeUInt16LE(8,10);c.writeUInt16LE(0x5821,14);c.writeUInt32LE(checksum,16);c.writeUInt32LE(data.length,20);c.writeUInt32LE(raw.length,24);c.writeUInt16LE(name.length,28);c.writeUInt32LE(offset,42);central.push(c,name);offset+=h.length+name.length+data.length;}
const end=Buffer.alloc(22),centralSize=central.reduce((n,b)=>n+b.length,0);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(centralSize,12);end.writeUInt32LE(offset,16);const target=path.join(root,'dist',`chronoalbum-${version}.zip`);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,Buffer.concat([...locals,...central,end]));console.log(`${target}\n${files.length} files, ${fs.statSync(target).size} bytes`);
