'use strict';
window.ChronoInteractions=(()=>{
  const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
  function sidebar(shell,{initial,onCommit,label}) {
    const handle=document.createElement('div');handle.className='sidebar-resizer';handle.tabIndex=0;handle.setAttribute('role','separator');handle.setAttribute('aria-orientation','vertical');handle.setAttribute('aria-label',label);handle.title=label;shell.append(handle);
    let preferred=Number(initial)>=180?Number(initial):null,drag=null;
    const limits=()=>({min:180,max:Math.max(180,Math.min(360,innerWidth-720))});
    const defaultWidth=()=>innerWidth<=1150?194:218;
    function apply(value) {
      const {min,max}=limits(),width=Math.round(clamp(value??defaultWidth(),min,max));
      shell.style.setProperty('--sidebar-width',width+'px');shell.classList.toggle('sidebar-compact',width<210);
      handle.setAttribute('aria-valuemin',min);handle.setAttribute('aria-valuemax',max);handle.setAttribute('aria-valuenow',width);
      return width;
    }
    const persist=()=>Promise.resolve(onCommit(preferred)).catch(()=>{});
    function finish(event) { if(!drag||(event?.pointerId!=null&&event.pointerId!==drag.id))return;const id=drag.id;drag=null;document.body.classList.remove('resizing-sidebar');if(handle.hasPointerCapture(id))handle.releasePointerCapture(id);void persist(); }
    handle.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();drag={id:e.pointerId,x:e.clientX,width:Number(handle.getAttribute('aria-valuenow'))};document.body.classList.add('resizing-sidebar');try{handle.setPointerCapture(e.pointerId);}catch(e){}};
    handle.onpointermove=e=>{if(!drag||e.pointerId!==drag.id)return;preferred=apply(drag.width+e.clientX-drag.x);};
    handle.onpointerup=finish;handle.onpointercancel=finish;handle.onlostpointercapture=finish;
    handle.ondblclick=()=>{preferred=null;apply(null);void persist();};
    handle.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','Home'].includes(e.key))return;e.preventDefault();preferred=e.key==='Home'?null:apply(Number(handle.getAttribute('aria-valuenow'))+(e.key==='ArrowLeft'?-16:16));apply(preferred);void persist();};
    const resize=()=>apply(preferred);window.addEventListener('resize',resize);window.addEventListener('blur',finish);apply(preferred);
    return ()=>{drag=null;document.body.classList.remove('resizing-sidebar');window.removeEventListener('resize',resize);window.removeEventListener('blur',finish);handle.remove();};
  }
  class MediaViewport {
    constructor(stage,media,onChange) {
      this.stage=stage;this.media=media;this.onChange=onChange;this.model={zoom:1,angle:0,flipX:1,flipY:1,x:0,y:0};this.drag=null;this.disposed=false;
      media.draggable=false;
      this.load=()=>this.update();media.addEventListener('load',this.load);media.addEventListener('loadedmetadata',this.load);
      this.wheel=e=>{if(!this.dimensions().width)return;e.preventDefault();const delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?stage.clientHeight:1);this.setZoom(this.model.zoom*Math.exp(-clamp(delta,-180,180)*.0028),e.clientX,e.clientY);};stage.addEventListener('wheel',this.wheel,{passive:false});
      this.down=e=>{
        if(e.button!==0||this.model.zoom<=1.001||e.target.closest('button,input'))return;
        if(media.tagName==='VIDEO'&&e.target===media&&e.offsetY>media.clientHeight-48)return;
        e.preventDefault();this.drag={id:e.pointerId,clientX:e.clientX,clientY:e.clientY,x:this.model.x,y:this.model.y};stage.classList.add('is-panning');try{stage.setPointerCapture(e.pointerId);}catch(e){}
      };
      this.move=e=>{if(!this.drag||e.pointerId!==this.drag.id)return;this.model.x=this.drag.x+e.clientX-this.drag.clientX;this.model.y=this.drag.y+e.clientY-this.drag.clientY;this.update();};
      this.up=e=>{if(!this.drag||(e?.pointerId!=null&&e.pointerId!==this.drag.id))return;const id=this.drag.id;this.drag=null;stage.classList.remove('is-panning');if(stage.hasPointerCapture(id))stage.releasePointerCapture(id);};
      this.double=e=>{if(media.tagName==='VIDEO'||e.target.closest('button,input'))return;e.preventDefault();if(this.model.zoom>1.01)this.fit();else this.actualSize();};
      stage.addEventListener('pointerdown',this.down);stage.addEventListener('pointermove',this.move);stage.addEventListener('pointerup',this.up);stage.addEventListener('pointercancel',this.up);stage.addEventListener('lostpointercapture',this.up);stage.addEventListener('dblclick',this.double);
      this.observer=new ResizeObserver(()=>this.update());this.observer.observe(stage);this.update();
    }
    dimensions(){return {width:this.media.naturalWidth||this.media.videoWidth||0,height:this.media.naturalHeight||this.media.videoHeight||0};}
    geometry() {
      const {width,height}=this.dimensions(),turned=this.model.angle%180!==0,availableWidth=Math.max(1,this.stage.clientWidth-48),availableHeight=Math.max(1,this.stage.clientHeight-48);
      const fit=width&&height?Math.min(1,availableWidth/(turned?height:width),availableHeight/(turned?width:height)):1;
      return {width,height,fit,availableWidth,availableHeight,turned};
    }
    update() {
      if(this.disposed)return;const g=this.geometry(),m=this.model;
      const visualWidth=(g.turned?g.height:g.width)*g.fit*m.zoom,visualHeight=(g.turned?g.width:g.height)*g.fit*m.zoom;
      const maxX=Math.max(0,(visualWidth-g.availableWidth)/2),maxY=Math.max(0,(visualHeight-g.availableHeight)/2);
      m.x=clamp(m.x,-maxX,maxX);m.y=clamp(m.y,-maxY,maxY);
      this.media.style.width=g.width*g.fit+'px';this.media.style.height=g.height*g.fit+'px';
      this.media.style.transform=`translate(-50%, -50%) translate(${m.x}px, ${m.y}px) rotate(${m.angle}deg) scale(${m.zoom*m.flipX}, ${m.zoom*m.flipY})`;
      this.stage.classList.toggle('can-pan',maxX>0||maxY>0);
      this.onChange?.({...m,percent:Math.round(g.fit*m.zoom*100),loaded:!!g.width,maxZoom:Math.max(32,1/g.fit)});
    }
    setZoom(value,clientX,clientY) {
      const g=this.geometry();if(!g.width)return;const old=this.model.zoom,next=clamp(value,.1,Math.max(32,1/g.fit)),ratio=next/old,rect=this.stage.getBoundingClientRect();
      const anchorX=(clientX??rect.left+rect.width/2)-rect.left-rect.width/2,anchorY=(clientY??rect.top+rect.height/2)-rect.top-rect.height/2;
      this.model.x=anchorX-(anchorX-this.model.x)*ratio;this.model.y=anchorY-(anchorY-this.model.y)*ratio;this.model.zoom=next;this.update();
    }
    fit(){this.model.zoom=1;this.model.x=0;this.model.y=0;this.update();}
    actualSize(){this.setZoom(1/this.geometry().fit);}
    rotate(degrees){this.model.angle=(this.model.angle+degrees+360)%360;this.model.x=0;this.model.y=0;this.update();}
    flip(axis){this.model[axis==='x'?'flipX':'flipY']*=-1;this.update();}
    reset(){this.model={zoom:1,angle:0,flipX:1,flipY:1,x:0,y:0};this.update();}
    destroy() {
      this.disposed=true;this.up();this.observer.disconnect();this.media.removeEventListener('load',this.load);this.media.removeEventListener('loadedmetadata',this.load);
      for(const [type,listener] of [['wheel',this.wheel],['pointerdown',this.down],['pointermove',this.move],['pointerup',this.up],['pointercancel',this.up],['lostpointercapture',this.up],['dblclick',this.double]])this.stage.removeEventListener(type,listener);
    }
  }
  let activeContext=null;
  function closeContextMenu(){activeContext?.(null);}
  function contextMenu(items,{x,y}={}) {
    closeContextMenu();
    return new Promise(resolve=>{
      const previous=document.activeElement,menu=document.createElement('div');menu.className='media-context-menu';menu.setAttribute('role','menu');menu.tabIndex=-1;
      let closed=false;
      function finish(action){if(closed)return;closed=true;menu.remove();document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',keys,true);window.removeEventListener('resize',cancel);window.removeEventListener('blur',cancel);if(activeContext===finish)activeContext=null;if(previous?.isConnected)previous.focus({preventScroll:true});resolve(action);}
      const cancel=()=>finish(null),outside=e=>{if(!menu.contains(e.target))finish(null);};
      const buttons=()=>[...menu.querySelectorAll('button:not(:disabled)')];
      function keys(e){if(!['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End','Enter',' ','Escape','Tab'].includes(e.key))return;e.preventDefault();e.stopImmediatePropagation();if(e.key==='Escape'||e.key==='Tab'){finish(null);return;}const list=buttons(),i=list.indexOf(document.activeElement);if(e.key==='Enter'||e.key===' '){document.activeElement?.click();return;}let next=i;if(e.key==='ArrowDown')next=(i+1)%list.length;if(e.key==='ArrowUp')next=(i-1+list.length)%list.length;if(e.key==='Home')next=0;if(e.key==='End')next=list.length-1;list[next]?.focus();}
      for(const item of items){if(item.type==='separator'){const line=document.createElement('div');line.className='context-divider';line.setAttribute('role','separator');menu.append(line);continue;}const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');button.dataset.action=item.action;button.textContent=item.label;button.disabled=item.enabled===false;button.onclick=()=>finish(item.action);menu.append(button);}
      menu.oncontextmenu=e=>e.preventDefault();document.body.append(menu);const rect=menu.getBoundingClientRect();menu.style.left=clamp(x??20,8,Math.max(8,innerWidth-rect.width-8))+'px';menu.style.top=clamp(y??20,8,Math.max(8,innerHeight-rect.height-8))+'px';
      document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',keys,true);window.addEventListener('resize',cancel);window.addEventListener('blur',cancel);activeContext=finish;(buttons()[0]||menu).focus({preventScroll:true});
    });
  }
  return {sidebar,MediaViewport,contextMenu,closeContextMenu};
})();
