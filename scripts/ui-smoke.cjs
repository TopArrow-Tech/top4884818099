'use strict';
const assert=require('node:assert/strict');const fs=require('node:fs/promises');const path=require('node:path');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
module.exports=async function({win,rpc,dir}){
 const errors=[];win.webContents.on('console-message',event=>{if(String(event.message).includes('Uncaught'))errors.push(event.message);});
 const js=code=>win.webContents.executeJavaScript(code).catch(e=>{console.error('UI_STEP_FAILED',code);throw e;});
 const root=path.join(dir,'fixtures'),sub=path.join(root,'nested');await fs.mkdir(sub,{recursive:true});
 for(let i=0;i<9;i++)await fs.copyFile(path.join(__dirname,'..','icon.png'),path.join(i%2?root:sub,`memory_${i}.png`));
 const landscape=await js(`(()=>{const canvas=document.createElement('canvas');canvas.width=1800;canvas.height=900;const ctx=canvas.getContext('2d');ctx.fillStyle='#e7b75f';ctx.fillRect(0,0,900,900);ctx.fillStyle='#4c7eac';ctx.fillRect(900,0,900,900);return canvas.toDataURL('image/png');})()`);await fs.writeFile(path.join(sub,'memory_8.png'),Buffer.from(landscape.split(',')[1],'base64'));
 // Deterministic VP8 fixture generated locally; independent of window focus and capture throttling.
 await fs.copyFile(path.join(__dirname,'..','tests','fixtures','clip.webm'),path.join(root,'clip.webm'));
 const {directoryIdentity}=require('../app/store.cjs');
 const ids=[];for(const p of [root,sub]){const st=await fs.stat(p);ids.push(await rpc('addSource',{path:p,realPath:p,identity:directoryIdentity(st,p)}));}
 const id=await rpc('saveAlbum',{name:'时光 · Integration',description:'本地测试相簿',sources:ids});await rpc('scan',{ids});
 for(let i=0;i<100;i++){const jobs=await rpc('jobs');if(jobs.length&&jobs.every(j=>!['queued','running'].includes(j.state)))break;await wait(100);}
 assert.equal(await rpc('count',{albumId:id}),10);
 await js(`navigate('album',${id})`);await wait(2500);
 assert.equal(await js('document.querySelectorAll(".photo-card").length'),10);
 assert.equal(await js('document.querySelector("#result-count").textContent.includes("10")'),true);
 await js('document.querySelector(".photo-card").click()');await wait(800);assert.equal(await js('!!document.querySelector("#viewer")'),true);
 await js('document.querySelector("#viewer-favorite").click()');await wait(200);assert.equal(await rpc('count',{favorite:true}),1);
 await js('document.querySelector("#set-cover").click()');await wait(200);assert.ok((await rpc('albums')).find(a=>a.id===id).cover_id);
 await js('document.querySelector("#viewer-next").click()');await wait(300);assert.equal(await js('!!document.querySelector("#viewer")'),true);
 await js('document.querySelector("#viewer-close").click()');
 await require('./interaction-check.cjs')({win,js,dir});
 await js(`document.querySelector('select[name=kind]').value='video';document.querySelector('select[name=kind]').dispatchEvent(new Event('change',{bubbles:true}))`);await wait(800);assert.equal(await js('state.count'),1);
 await js('document.querySelector(".photo-card").click()');await wait(1200);console.log('VIDEO_STATE',await js('({error:document.querySelector("video").error?.message,ready:document.querySelector("video").readyState,src:document.querySelector("video").currentSrc,width:document.querySelector("video").videoWidth})'));assert.equal(await js('document.querySelector("video").videoWidth'),160);await js('closeViewer()');
 const indexedVideo=(await rpc('query',{kind:'video'}))[0];for(let i=0;i<150;i++){if((await rpc('detail',{id:indexedVideo.id})).width===160)break;await wait(100);}assert.equal((await rpc('detail',{id:indexedVideo.id})).width,160);
 await js(`navigate('settings')`);await wait(300);await js('document.querySelector("#language").click()');await wait(400);assert.equal(await js('document.documentElement.lang'),'en');
 await js(`navigate('home')`);await wait(300);await fs.writeFile(path.join(dir,'home.png'),(await win.webContents.capturePage()).toPNG());
 await js(`navigate('album',${id})`);await wait(1800);await fs.writeFile(path.join(dir,'gallery.png'),(await win.webContents.capturePage()).toPNG());
 await require('./thumbnail-check.cjs')({win,rpc,js,dir,albumId:id});
 await require('./layout-check.cjs')({win,js,dir});
 await js(`state.count=1000000;state.pages.clear();state.paintVersion++;paintGrid();document.querySelector('#gallery-scroll').scrollTop=8000000;paintGrid();`);await wait(200);
 assert.equal(await js('Number([...document.querySelectorAll("[data-index]")].at(-1).dataset.index)'),999999);assert.ok(await js('document.querySelectorAll(".photo-card").length<200'));await js('loadResults()');
 await js(`navigate('sources')`);await wait(300);assert.equal(await js('document.querySelectorAll("[data-relocate]").length'),2);await js(`navigate('album',${id})`);await wait(300);
 await js(`editAlbum(currentAlbum())`);await wait(200);assert.equal(await js('document.querySelectorAll("[data-source]:checked").length'),2);await js('document.querySelector("#editor-cancel").click()');
 const offlineRoot=path.join(dir,'disconnected');await fs.rename(root,offlineRoot);await rpc('scan',{ids});
 for(let i=0;i<80;i++){if((await rpc('jobs')).every(j=>!['queued','running'].includes(j.state)))break;await wait(100);}
 assert.equal(await rpc('count',{albumId:id}),10);assert.ok((await rpc('sources')).every(s=>s.status==='offline'));await js(`navigate('album',${id})`);await wait(800);assert.ok(await js('[...document.querySelectorAll(".photo-card img")].some(i=>i.naturalWidth>0)'));await fs.rename(offlineRoot,root);
 assert.deepEqual(await fs.readFile(path.join(root,'memory_1.png')),await fs.readFile(path.join(__dirname,'..','icon.png')));
 assert.deepEqual(errors,[]);console.log('CHRONO_UI_TEST PASS: overlap, scan, virtual grid, detail, favorite, cover, video playback, bilingual, editor, original integrity');
};
