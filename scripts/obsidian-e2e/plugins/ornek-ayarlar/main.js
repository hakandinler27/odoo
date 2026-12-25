'use strict';
/* Onedaisy Note uyumluluk testi: rollup çıktısı biçiminde (CommonJS) örnek eklenti. */

var obsidian = require('obsidian');

const DEFAULT_SETTINGS = {
    selam: 'Merhaba',
    not: '',
    acik: false,
    tur: 'kisa',
    boyut: 12,
    renk: '#ff0000',
    arama: '',
    bicim: 'YYYY-MM-DD',
    sayac: 0,
};

class NotSecici extends obsidian.SuggestModal {
    getSuggestions(query) {
        const q = query.toLowerCase();
        return this.app.vault.getMarkdownFiles().filter((f) => f.basename.toLowerCase().includes(q));
    }
    renderSuggestion(file, el) {
        el.createEl('div', { text: file.basename });
        el.createEl('small', { text: file.path, cls: 'ornek-oneri-not' });
    }
    onChooseSuggestion(file, evt) {
        window.__obAyar.chosen = file.path;
        this.app.workspace.getLeaf(false).openFile(file);
    }
}

class MeyveSecici extends obsidian.FuzzySuggestModal {
    getItems() {
        return ['Elma', 'Armut', 'Kiraz', 'Karpuz'];
    }
    getItemText(item) {
        return item;
    }
    onChooseItem(item, evt) {
        window.__obAyar.fruit = item;
        new obsidian.Notice('Seçilen: ' + item);
    }
}

class OnayPenceresi extends obsidian.Modal {
    onOpen() {
        const { contentEl } = this;
        this.setTitle('Örnek pencere');
        contentEl.createEl('p', { text: 'Bu bir Obsidian Modal penceresidir.', cls: 'ornek-ayar-kutu' });
        new obsidian.Setting(contentEl).addButton((btn) => btn
            .setButtonText('Tamam')
            .setCta()
            .onClick(() => {
            window.__obAyar.modal = 'tamam';
            this.close();
        }));
    }
    onClose() {
        this.contentEl.empty();
        window.__obAyar.modalClosed = true;
    }
}

class AyarSekmesi extends obsidian.PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }
    display() {
        const { containerEl } = this;
        containerEl.empty();
        const s = this.plugin.settings;
        const save = (key) => async (value) => {
            s[key] = value;
            await this.plugin.saveSettings();
        };
        new obsidian.Setting(containerEl).setName('Genel').setHeading();
        new obsidian.Setting(containerEl)
            .setName('Selam metni')
            .setDesc('Bildirimde gösterilecek metin')
            .addText((text) => text.setPlaceholder('Merhaba').setValue(s.selam).onChange(save('selam')));
        new obsidian.Setting(containerEl)
            .setName('Not')
            .addTextArea((area) => area.setValue(s.not).onChange(save('not')));
        new obsidian.Setting(containerEl)
            .setName('Açık')
            .addToggle((toggle) => toggle.setValue(s.acik).onChange(save('acik')));
        new obsidian.Setting(containerEl)
            .setName('Tür')
            .addDropdown((dd) => dd.addOption('kisa', 'Kısa').addOptions({ uzun: 'Uzun', orta: 'Orta' }).setValue(s.tur).onChange(save('tur')));
        new obsidian.Setting(containerEl)
            .setName('Boyut')
            .addSlider((slider) => slider.setLimits(8, 32, 1).setValue(s.boyut).setDynamicTooltip().onChange(save('boyut')));
        new obsidian.Setting(containerEl)
            .setName('Renk')
            .addColorPicker((color) => color.setValue(s.renk).onChange(save('renk')));
        new obsidian.Setting(containerEl)
            .setName('Arama')
            .addSearch((search) => search.setPlaceholder('ara…').setValue(s.arama).onChange(save('arama')));
        const bicim = new obsidian.Setting(containerEl).setName('Tarih biçimi');
        bicim.addMomentFormat((format) => format
            .setDefaultFormat('YYYY-MM-DD')
            .setValue(s.bicim)
            .setSampleEl(bicim.descEl.createSpan({ cls: 'ornek-bicim-ornek' }))
            .onChange(save('bicim')));
        new obsidian.Setting(containerEl)
            .setName('Sayaç')
            .setDesc('Şimdi: ' + s.sayac)
            .addButton((btn) => btn.setButtonText('Artır').setCta().onClick(async () => {
            s.sayac++;
            await this.plugin.saveSettings();
            this.display();
        }))
            .addExtraButton((btn) => btn.setIcon('reset').setTooltip('Sıfırla').onClick(async () => {
            s.sayac = 0;
            await this.plugin.saveSettings();
            this.display();
        }));
    }
}

class OrnekAyarlar extends obsidian.Plugin {
    async onload() {
        window.__obAyar = {};
        await this.loadSettings();
        window.__obAyar.loaded = JSON.parse(JSON.stringify(this.settings));
        this.addSettingTab(new AyarSekmesi(this.app, this));
        this.addCommand({ id: 'not-sec', name: 'Not seç', callback: () => new NotSecici(this.app).open() });
        this.addCommand({ id: 'meyve-sec', name: 'Meyve seç', callback: () => new MeyveSecici(this.app).open() });
        this.addCommand({ id: 'pencere', name: 'Pencere aç', callback: () => new OnayPenceresi(this.app).open() });
        this.addCommand({
            id: 'menu', name: 'Menü göster', callback: () => {
                const menu = new obsidian.Menu();
                menu.addItem((item) => item.setTitle('Birinci').setIcon('star').onClick(() => { window.__obAyar.menu = 'bir'; }));
                menu.addSeparator();
                menu.addItem((item) => item.setTitle('İkinci').onClick(() => { window.__obAyar.menu = 'iki'; }));
                menu.showAtPosition({ x: 200, y: 200 });
            },
        });
        this.addCommand({ id: 'selam', name: 'Selam ver', callback: () => new obsidian.Notice(this.settings.selam + '!') });
    }
    async loadSettings() {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    }
    async saveSettings() {
        await this.saveData(this.settings);
    }
}

module.exports = OrnekAyarlar;
