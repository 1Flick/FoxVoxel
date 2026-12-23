'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('foxUpdates',{
  read:()=>ipcRenderer.invoke('fox:update','read'),
  setEnabled:value=>ipcRenderer.invoke('fox:update','toggle',value),
  check:()=>ipcRenderer.invoke('fox:update','check'),
  onState:callback=>ipcRenderer.on('fox:update-state',(_,state)=>callback(state))
});
