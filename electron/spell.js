// Yazım denetimi: sözlük dilleri (Türkçe + İngilizce) ve editördeki sağ tık menüsü (öneriler, sözlüğe ekleme, pano).
// Windows'ta işletim sisteminin denetleyicisi, Linux'ta Chromium'un indirdiği Hunspell sözlükleri kullanılır;
// macOS dili kendisi seçer. Ayar kapalıyken denetleyici de kapalıdır, yani sözlük indirilmez.
import { Menu } from 'electron';
import { L } from '../shared/i18n.js';

const WANTED = ['tr', 'en-US'];

/**
 * Ayarı oturuma uygular. @param {Electron.Session} session @param {boolean} enabled
 * @returns {string[]} etkin diller
 */
export function setSpellcheck(session, enabled) {
  if (enabled && process.platform !== 'darwin') {
    const known = session.availableSpellCheckerLanguages;
    // Listede "tr" yerine "tr-TR" gibi bölgeli yazım olabilir.
    const languages = WANTED.map((lang) => known.find((k) => k === lang) ?? known.find((k) => k.split('-')[0] === lang.split('-')[0])).filter(Boolean);
    if (languages.length) session.setSpellCheckerLanguages(languages);
  }
  session.setSpellCheckerEnabled(!!enabled);
  return enabled ? session.getSpellCheckerLanguages() : [];
}

/** Düzenlenebilir alanın sağ tık menüsü. Arayüzün kendi menüsünü açtığı yerlerde bu olay hiç gelmez. */
export function attachSpellMenu(win) {
  const { webContents } = win;
  webContents.on('context-menu', (_e, params) => {
    if (!params.isEditable) return;
    const { editFlags, misspelledWord: word } = params;
    /** @type {Electron.MenuItemConstructorOptions[]} */
    const items = [];
    if (word) {
      const suggestions = params.dictionarySuggestions.slice(0, 6);
      for (const s of suggestions) items.push({ label: s, click: () => webContents.replaceMisspelling(s) });
      if (!suggestions.length) items.push({ label: L('Öneri yok'), enabled: false });
      items.push(
        { type: 'separator' },
        { label: L('Sözlüğe ekle'), click: () => webContents.session.addWordToSpellCheckerDictionary(word) },
        { type: 'separator' },
      );
    }
    items.push(
      { label: L('Kes'), enabled: editFlags.canCut, click: () => webContents.cut() },
      { label: L('Kopyala'), enabled: editFlags.canCopy, click: () => webContents.copy() },
      { label: L('Yapıştır'), enabled: editFlags.canPaste, click: () => webContents.paste() },
      { label: L('Düz metin olarak yapıştır'), enabled: editFlags.canPaste, click: () => webContents.pasteAndMatchStyle() },
      { type: 'separator' },
      { label: L('Tümünü seç'), enabled: editFlags.canSelectAll, click: () => webContents.selectAll() },
    );
    Menu.buildFromTemplate(items).popup({ window: win });
  });
}
