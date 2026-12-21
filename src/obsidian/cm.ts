// Eklentilerin `require('@codemirror/…')` ile aldığı modüller. Editörün kullandığı kopyaların AYNISI olmalıdır
// (farklı bir kopyadan gelen uzantı/StateField editörde çalışmaz); bu yüzden tek bir yerden dışa aktarılır.
import * as autocomplete from '@codemirror/autocomplete';
import * as commands from '@codemirror/commands';
import * as langMarkdown from '@codemirror/lang-markdown';
import * as language from '@codemirror/language';
import * as search from '@codemirror/search';
import * as state from '@codemirror/state';
import * as view from '@codemirror/view';
import * as lezerCommon from '@lezer/common';
import * as lezerHighlight from '@lezer/highlight';
import * as lezerLr from '@lezer/lr';
import * as lezerMarkdown from '@lezer/markdown';

export const CM_MODULES: Record<string, unknown> = {
  '@codemirror/autocomplete': autocomplete,
  '@codemirror/commands': commands,
  '@codemirror/lang-markdown': langMarkdown,
  '@codemirror/language': language,
  '@codemirror/search': search,
  '@codemirror/state': state,
  '@codemirror/view': view,
  '@lezer/common': lezerCommon,
  '@lezer/highlight': lezerHighlight,
  '@lezer/lr': lezerLr,
  '@lezer/markdown': lezerMarkdown,
};
