'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('tunnel',{read:()=>ipcRenderer.invoke('read'),save:(c,k)=>ipcRenderer.invoke('save',c,k),key:()=>ipcRenderer.invoke('key'),copy:()=>ipcRenderer.invoke('copy'),connect:()=>ipcRenderer.invoke('connect'),disconnect:()=>ipcRenderer.invoke('disconnect'),environment:()=>ipcRenderer.invoke('environment'),installGuide:k=>ipcRenderer.invoke('install-guide',k),diagnostic:()=>ipcRenderer.invoke('export'),quit:()=>ipcRenderer.invoke('quit'),onState:f=>ipcRenderer.on('state',(_,s)=>f(s))});
