'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('chrono',{
  call:(method,args)=>ipcRenderer.invoke('api',method,args),
  subscribe:callback=>{const listener=(_event,data)=>callback(data);ipcRenderer.on('event',listener);return()=>ipcRenderer.removeListener('event',listener);}
});
