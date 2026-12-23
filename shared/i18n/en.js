// İngilizce sözlük: parçalar shared/i18n/en/ altında, anahtar koddaki Türkçe metin.
import core from './en/core.js';
import editor from './en/editor.js';
import features from './en/features.js';
import ghsync from './en/ghsync.js';
import notify from './en/notify.js';
import settings from './en/settings.js';
import views from './en/views.js';

export const PARTS = { core, editor, features, ghsync, notify, settings, views };
export const en = { ...core, ...editor, ...features, ...ghsync, ...notify, ...settings, ...views };
