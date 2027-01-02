'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('admin',{read:()=>ipcRenderer.invoke('admin-read'),save:c=>ipcRenderer.invoke('admin-save',c),bootstrap:(u,p)=>ipcRenderer.invoke('admin-bootstrap',u,p),ledger:()=>ipcRenderer.invoke('admin-ledger'),copy:t=>ipcRenderer.invoke('admin-copy',t),issue:(c,n,k)=>ipcRenderer.invoke('admin-issue',c,n,k)});
