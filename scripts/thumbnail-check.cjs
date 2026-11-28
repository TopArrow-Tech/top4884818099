'use strict';
const assert=require('node:assert/strict');const fs=require('node:fs/promises');const path=require('node:path');const {nativeImage}=require('electron');const {cacheFiles,CACHE_ENGINE}=require('../app/cache-files.cjs');
module.exports=async({win,rpc,js,dir,albumId})=>{
 const execute=js;js=code=>execute(`(async()=>{${code}})()`);
 const photo=(await rpc('query',{albumId,q:'memory_8',limit:1}))[0];assert.ok(photo);
 // A square legacy icon is intentionally stored for a real 2:1 PNG.
 const stale=nativeImage.createFromPath(path.join(__dirname,'..','icon.png')).resize({width:100,height:100}).toJPEG(70),old=cacheFiles(dir,{id:photo.id,revision:photo.revision,engine:0});await fs.mkdir(path.dirname(old.thumb),{recursive:true});for(const file of Object.values(old))await fs.writeFile(file,stale);await rpc('cacheSaved',{id:photo.id,revision:photo.revision,engine:0,bytes:stale.length*2});
 const rendered=await js(`const image=new Image();image.crossOrigin='anonymous';await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src='chrono://thumb/${photo.id}?cache=2&repair-regression=1';});const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);return {width:image.naturalWidth,height:image.naturalHeight,left:[...ctx.getImageData(Math.floor(canvas.width*.25),Math.floor(canvas.height*.5),1,1).data],right:[...ctx.getImageData(Math.floor(canvas.width*.75),Math.floor(canvas.height*.5),1,1).data]};`);
 assert.equal(rendered.width,440);assert.equal(rendered.height,220);assert.ok(Math.abs(rendered.left[0]-231)<8&&Math.abs(rendered.left[1]-183)<8);assert.ok(Math.abs(rendered.right[0]-76)<8&&Math.abs(rendered.right[2]-172)<8);assert.equal((await rpc('cacheInfo',{id:photo.id})).engine,CACHE_ENGINE);for(const file of Object.values(old))assert.equal(await fs.access(file).then(()=>true,()=>false),false);
 await rpc('cover',{albumId,id:photo.id});await js(`await navigate('home');for(let i=0;i<100&&!document.querySelector('.album-image.is-loaded');i++)await new Promise(r=>setTimeout(r,20));`);
 assert.equal(await js(`return getComputedStyle(document.querySelector('.album-image .cover-icon')).display;`),'none');
 // Re-render while the image is already available to exercise cached load completion.
 await js(`await renderHome();for(let i=0;i<100&&!document.querySelector('.album-image.is-loaded');i++)await new Promise(r=>setTimeout(r,20));`);assert.equal(await js(`return getComputedStyle(document.querySelector('.album-image .cover-icon')).display;`),'none');
 await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');await fs.writeFile(path.join(dir,'cover-fixed.png'),(await win.webContents.capturePage()).toPNG());await js(`await navigate('album',${albumId});`);
 console.log('CHRONO_THUMBNAILS PASS: actual PNG pixels/aspect/color, automatic legacy icon repair, versioned cache, cover placeholder hidden including cached loads');
};
