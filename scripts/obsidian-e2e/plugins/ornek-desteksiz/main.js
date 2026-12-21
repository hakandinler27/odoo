'use strict';
/* Bilerek desteklenmeyen API kullanan örnek: yumuşak başarısızlık sınanır. */
var obsidian = require('obsidian');

let fs = null;
let fsError = null;
try {
    fs = require('fs');
} catch (e) {
    fsError = String(e.message || e);
}

class Oneri extends obsidian.EditorSuggest {
    onTrigger() { return null; }
    getSuggestions() { return []; }
}

class Desteksiz extends obsidian.Plugin {
    async onload() {
        const state = window.__obDesteksiz = { fs: fs !== null, fsError };
        // Electron da yok
        try { require('electron'); state.electron = true; } catch (e) { state.electron = false; state.electronError = String(e.message || e); }
        // CSP: eval / new Function engellenir
        try { state.evalResult = new Function('return 1 + 1')(); } catch (e) { state.evalBlocked = true; }
        // Desteklenmeyen dışa aktarımlar
        this.registerEditorSuggest(new Oneri(this.app));
        const prism = obsidian.loadPrism();
        state.prismType = typeof prism;
        state.isFsAdapter = this.app.vault.adapter instanceof obsidian.FileSystemAdapter;
        // Obsidian'ın iç yapıları
        const daily = this.app.internalPlugins.getPluginById('daily-notes');
        state.daily = String(daily && daily.enabled);
        this.app.setting.open();
        this.app.workspace.leftSplit.collapse();
        // Desteklenmeyen olay
        this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => { state.fileMenu = true; }));
        this.registerObsidianProtocolHandler('ornek', () => { });
        // Öte yandan desteklenen kısım çalışmaya devam eder
        this.addCommand({ id: 'calisiyor', name: 'Yine de çalışıyor', callback: () => { state.ran = true; new obsidian.Notice('Desteksiz eklenti komutu çalıştı'); } });
        state.other = this.app.plugins.plugins['ornek-komutlar'] ? 'var' : 'yok';
        state.missing = this.app.plugins.plugins['dataview'] === undefined;
        state.loaded = true;
    }
}
module.exports = Desteksiz;
