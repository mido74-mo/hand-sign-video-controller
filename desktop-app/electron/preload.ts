import { contextBridge, ipcRenderer } from 'electron';

export interface ElectronAPI {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  send: (channel: string, ...args: unknown[]) => void;
  on: (channel: string, func: (...args: unknown[]) => void) => () => void;
  once: (channel: string, func: (...args: unknown[]) => void) => void;
  getVersion: () => Promise<string>;
}

contextBridge.exposeInMainWorld('electronAPI', {
  invoke: (_channel: string, ..._args: unknown[]) => {
    return ipcRenderer.invoke(_channel, ..._args);
  },
  send: (_channel: string, ..._args: unknown[]) => {
    ipcRenderer.send(_channel, ..._args);
  },
  on: (_channel: string, func: (...args: unknown[]) => void) => {
    const subscription = (_event: unknown, ...args: unknown[]) => func(...args);
    ipcRenderer.on(_channel, subscription);
    return () => ipcRenderer.off(_channel, subscription);
  },
  once: (_channel: string, func: (...args: unknown[]) => void) => {
    ipcRenderer.once(_channel, (_event: unknown, ...args: unknown[]) => func(...args));
  },
  getVersion: () => ipcRenderer.invoke('app:get-version'),
} satisfies ElectronAPI);

declare global {
  interface Window {
    electronAPI: ElectronAPI;
  }
}
