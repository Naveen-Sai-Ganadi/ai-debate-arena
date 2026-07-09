import { contextBridge, ipcRenderer } from "electron";

const api = {
  saveTranscript: (fileName: string, content: string): Promise<string> =>
    ipcRenderer.invoke("save-transcript", fileName, content),
  saveTranscriptAs: (fileName: string, content: string): Promise<string> =>
    ipcRenderer.invoke("save-transcript-as", fileName, content),
  reveal: (filePath: string): Promise<void> => ipcRenderer.invoke("reveal", filePath),
};

contextBridge.exposeInMainWorld("api", api);

export type Api = typeof api;
