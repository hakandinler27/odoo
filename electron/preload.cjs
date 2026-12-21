const { contextBridge, ipcRenderer } = require('electron');

const call =
  (channel) =>
  (...args) =>
    ipcRenderer.invoke(channel, ...args);

const on = (channel) => (cb) => {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('api', {
  getVault: call('vault:get'),
  chooseVault: call('vault:choose'),
  snapshot: call('vault:snapshot'),
  readNote: call('note:read'),
  writeNote: call('note:write'),
  createNote: call('note:create'),
  createFolder: call('folder:create'),
  saveAttachment: call('attachment:save'),
  rename: call('entry:rename'),
  remove: call('entry:delete'),
  backlinks: call('index:backlinks'),
  outgoing: call('index:outgoing'),
  search: call('index:search'),
  tableRows: call('index:table'),
  setProperty: call('note:setProperty'),
  replacePreview: call('replace:preview'),
  replaceApply: call('replace:apply'),
  exportPdf: call('export:pdf'),
  openExport: call('export:open'),
  print: call('export:print'),
  graph: call('index:graph'),
  listHistory: call('history:list'),
  readHistory: call('history:read'),
  deletedNotes: call('history:deleted'),
  snapshotNote: call('history:snapshot'),
  removeHistory: call('history:remove'),
  unlinked: call('index:unlinked'),
  linkMention: call('index:linkMention'),
  listPlugins: call('plugins:list'),
  createSamplePlugin: call('plugins:createSample'),
  openPluginFolder: call('plugins:openFolder'),
  openExternal: call('shell:openExternal'),
  openFile: call('shell:openFile'),
  listSnippets: call('snippets:list'),
  openSnippetFolder: call('snippets:openFolder'),
  readData: call('data:read'),
  writeData: call('data:write'),
  popout: call('window:popout'),
  closeWindow: call('window:close'),
  appVersion: call('app:version'),
  updateInfo: call('update:info'),
  checkUpdate: call('update:check'),
  downloadUpdate: call('update:download'),
  installUpdate: call('update:install'),
  setAutoUpdate: call('update:setAuto'),
  onUpdateStatus: on('update:status'),
  onVaultChanged: on('vault:changed'),
  onDataChanged: on('data:changed'),
  onFlush: on('window:flush'),
  gitStatus: call('gitsync:status'),
  gitInit: call('gitsync:init'),
  gitSetRemote: call('gitsync:setRemote'),
  gitSync: call('gitsync:sync'),
  gitResolve: call('gitsync:resolve'),
  gitAbort: call('gitsync:abort'),
  gitFlushed: call('gitsync:flushed'),
  onGitFlush: on('gitsync:flush'),
  onGitMerged: on('gitsync:merged'),
  onGitState: on('gitsync:state'),
});
