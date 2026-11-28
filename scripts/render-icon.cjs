'use strict';
const {app,BrowserWindow}=require('electron');
const path=require('node:path');
const fs=require('node:fs/promises');
const {pathToFileURL}=require('node:url');
app.setPath('userData',path.join(process.env.TOPARROW_DATA_DIR,'icon-render'));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:512,height:512,transparent:true,backgroundColor:'#00000000',webPreferences:{contextIsolation:true,nodeIntegration:false}});
 const svg=await fs.readFile(path.join(__dirname,'..','assets','icon.svg'),'utf8');
 await win.loadURL('data:text/html,'+encodeURIComponent('<html style="overflow:hidden;background:transparent"><body style="margin:0;overflow:hidden"><style>svg{display:block;width:512px;height:512px}</style>'+svg+'</body></html>'));
 await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
 const png=(await win.webContents.capturePage({x:0,y:0,width:512,height:512})).resize({width:512,height:512}).toPNG();
 await fs.writeFile(path.join(__dirname,'..','icon.png'),png);console.log('ICON',png.length);app.quit();
});
