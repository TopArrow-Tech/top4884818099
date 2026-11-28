'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
module.exports=async({win,js,dir})=>{
  const execute=js;js=code=>execute(`(async()=>{${code}})()`);
  const cases=[];
  for(const language of ['zh','en']) {
    await js(`state.language=${JSON.stringify(language)};await render();`);
    for(const [width,height] of [[1024,700],[1280,800],[1440,900]]) {
      win.setContentSize(width,height);
      // Native window resizing and renderer layout settle independently on macOS.
      for(let attempt=0;attempt<50;attempt++){
        const [w,h]=win.getContentSize(),view=await js('return {w:innerWidth,h:innerHeight};');
        if(Math.abs(view.w-w)<2&&Math.abs(view.h-h)<2)break;
        await new Promise(r=>setTimeout(r,20));
      }
      await js(`await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const pool=await api('query',{...filters(),offset:0,limit:120});state.count=52;state.pages.clear();state.pages.set(0,Array.from({length:52},(_,i)=>({...pool[i%pool.length],name:(i===51?'最后一项 · Last photo with a long filename':'Memory '+String(i+1).padStart(2,'0'))+'.png'})));state.paintVersion++;document.querySelector('#result-count').textContent='52 '+t('results');paintGrid();`);
      for(const expanded of [false,true]) {
        await js(`document.querySelector('#filter-extra').classList.toggle('hidden',${!expanded});document.querySelector('#toggle-filters').setAttribute('aria-expanded',${JSON.stringify(String(expanded))});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));paintGrid();const scroll=document.querySelector('#gallery-scroll');scroll.scrollTop=scroll.scrollHeight;paintGrid();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));`);
        const m=await js(`return (()=>{const scroll=document.querySelector('#gallery-scroll'),last=document.querySelector('[data-index="51"]'),sr=scroll.getBoundingClientRect(),cr=last?.getBoundingClientRect(),date=last?.querySelector('.date').getBoundingClientRect();return {viewport:innerHeight,scrollBottom:sr.bottom,scrollHeight:sr.height,cardBottom:cr?.bottom,dateBottom:date?.bottom,bodyHeight:document.documentElement.scrollHeight,bodyWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth,lastVisible:!!last,horizontalOverflow:scroll.scrollWidth-scroll.clientWidth,count:state.count,lastRendered:[...document.querySelectorAll("[data-index]")].at(-1)?.dataset.index,scrollTop:scroll.scrollTop,totalHeight:scroll.scrollHeight};})()`);
        const label=`${language} ${width}x${height} filters=${expanded}`;
        assert.ok(m.lastVisible,`${label}: last card is missing ${JSON.stringify(m)}`);
        assert.ok(m.scrollHeight>70,`${label}: gallery collapsed`);
        assert.ok(m.scrollBottom<=m.viewport+1,`${label}: gallery extends below window: ${JSON.stringify(m)}`);
        assert.ok(m.dateBottom<=m.scrollBottom-10,`${label}: last date is clipped`);
        assert.ok(m.dateBottom<=m.cardBottom+1,`${label}: text is clipped within card`);
        assert.ok(m.bodyHeight<=m.viewport+1,`${label}: page overflows viewport`);
        assert.ok(m.bodyWidth<=m.viewportWidth+1&&m.horizontalOverflow<=1,`${label}: horizontal overflow`);
        cases.push(label);
        if(language==='zh'&&width===1440&&!expanded)await fs.writeFile(path.join(dir,'gallery-bottom.png'),(await win.webContents.capturePage()).toPNG());
      }
    }
  }
  await js(`state.language='zh';await render();`);
  await js(`const scroll=document.querySelector('#gallery-scroll');scroll.scrollTop=0;paintGrid();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));`);
  await fs.writeFile(path.join(dir,'gallery-refined.png'),(await win.webContents.capturePage()).toPNG());
  const applied=await js(`const period=[...document.querySelectorAll('[data-period]')].find(b=>b.dataset.period);if(period)await period.onclick();return document.querySelector('#filter-active-count').textContent;`);assert.equal(applied,'2','timeline date range should be reflected in filter count');
  await js(`await document.querySelector('#reset-filters').onclick();`);
  console.log('CHRONO_LAYOUT PASS',JSON.stringify(cases));
};
