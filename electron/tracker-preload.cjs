'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('foxTracker',{
  requestRTX:pt=>ipcRenderer.invoke('fox:driver','offer',pt),
  cancelRTX:()=>ipcRenderer.invoke('fox:driver','cancel'),
  helpRTX:()=>ipcRenderer.invoke('fox:driver','help'),
  progressRTX:fn=>{
    const listen=(_event,value)=>fn(value);
    ipcRenderer.on('fox:driver-progress',listen);
    return ()=>ipcRenderer.removeListener('fox:driver-progress',listen);
  },
  open:mode=>ipcRenderer.invoke('fox:tracker','open',mode),
  frame:(id,bytes)=>ipcRenderer.invoke('fox:tracker','frame',id,bytes),
  close:id=>ipcRenderer.invoke('fox:tracker','close',id)
});
