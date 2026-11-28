'use strict';
// Isolated decoder: receives indexed IDs only, never filesystem paths.
window.captureVideo=id=>new Promise((resolve,reject)=>{
  const video=document.createElement('video');video.muted=true;video.crossOrigin='anonymous';video.preload='auto';video.style.display='none';document.body.append(video);
  let finished=false,seek=false;
  const cleanup=()=>{clearTimeout(timer);video.pause();video.removeAttribute('src');video.load();video.remove();};
  const fail=()=>{if(finished)return;finished=true;cleanup();reject(Error('UNSUPPORTED_VIDEO_CODEC'));};
  const capture=()=>{
    if(finished||!video.videoWidth)return;
    const canvas=document.createElement('canvas'),scale=Math.min(1,1400/video.videoWidth,1400/video.videoHeight);canvas.width=Math.max(1,Math.round(video.videoWidth*scale));canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
    try{canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);const result={data:canvas.toDataURL('image/jpeg',0.82),width:video.videoWidth,height:video.videoHeight,duration:Number.isFinite(video.duration)?video.duration:null};finished=true;cleanup();resolve(result);}catch(e){fail();}
  };
  const timer=setTimeout(fail,12000);video.onerror=fail;
  video.onloadeddata=()=>{if(Number.isFinite(video.duration)&&video.duration>1&&!seek){seek=true;video.currentTime=Math.min(1,video.duration*.1);}else capture();};
  video.onseeked=capture;video.src=`chrono://original/${Number(id)}`;
});

// Decode actual image pixels. OS thumbnail services can return a document icon instead.
window.captureImage=id=>new Promise((resolve,reject)=>{
  const image=new Image();image.crossOrigin='anonymous';image.decoding='async';let finished=false;
  const cleanup=()=>{clearTimeout(timer);image.onload=null;image.onerror=null;image.removeAttribute('src');};
  const fail=()=>{if(finished)return;finished=true;cleanup();reject(Error('UNSUPPORTED_IMAGE_CODEC'));};
  const timer=setTimeout(fail,12000);image.onerror=fail;
  image.onload=()=>{
    if(finished)return;
    if(!image.naturalWidth||!image.naturalHeight){fail();return;}
    const width=image.naturalWidth,height=image.naturalHeight,scale=Math.min(1,1400/width,1400/height),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    try{const ctx=canvas.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);const result={data:canvas.toDataURL('image/jpeg',0.84),width,height};finished=true;cleanup();resolve(result);}catch(e){fail();}
  };
  image.src=`chrono://original/${Number(id)}`;
});
