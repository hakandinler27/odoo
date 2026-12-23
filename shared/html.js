// Küçük, bağışlayıcı bir HTML/XML ayrıştırıcı. DOM gerektirmez: ana süreçte, işçi iş parçacığında ve arayüzde
// aynı kod çalışır (web sayfası kaydetme, içe aktarma, biçimli yapıştırma). Girdi güvenilmez sayılır:
// hiçbir şey çalıştırılmaz ya da indirilmez, dış varlık (XXE) çözülmez, süre girdi boyuyla doğrusaldır ve
// ağacın derinliği sınırlıdır (özyinelemeli gezginler yığını taşırmasın).

/**
 * @typedef {{ text: string, parent?: HtmlNode }} TextNode
 * @typedef {{ tag: string, attrs: Record<string, string>, children: (HtmlNode | TextNode)[], parent: HtmlNode | null }} HtmlNode
 */

/** İç içelik sınırı: daha derindeki öğeler bu düzeyde düzleştirilir (içerikleri kaybolmaz). */
export const MAX_DEPTH = 100;

const set = (s) => new Set(s.split(' '));
const VOID = set('area base basefont br col embed frame hr img input keygen link meta param source track wbr');
/** İçeriği işaretleme olarak okunmayan öğeler. */
const RAW = set('script style textarea title xmp iframe noembed noframes');
const CLOSES_P = set(
  'address article aside blockquote center details dialog dir div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre section table ul',
);
const TABLE_PARTS = set('table thead tbody tfoot tr td th caption colgroup');

// Adlandırılmış varlıklar: yaygın olanların tamamı değil, belgelerde gerçekten görülen küme. Bilinmeyen ad metin kalır.
const LATIN1 =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml';
const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", AMP: '&', LT: '<', GT: '>', QUOT: '"', COPY: '©', REG: '®',
  OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š', Yuml: 'Ÿ', fnof: 'ƒ', circ: 'ˆ', tilde: '˜',
  ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '\u200c', zwj: '\u200d', lrm: '\u200e', rlm: '\u200f',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', dagger: '†', Dagger: '‡',
  bull: '•', hellip: '…', permil: '‰', prime: '′', Prime: '″', lsaquo: '‹', rsaquo: '›', oline: '‾', frasl: '⁄', euro: '€', trade: '™',
  larr: '←', uarr: '↑', rarr: '→', darr: '↓', harr: '↔', crarr: '↵', lArr: '⇐', uArr: '⇑', rArr: '⇒', dArr: '⇓', hArr: '⇔',
  forall: '∀', part: '∂', exist: '∃', empty: '∅', nabla: '∇', isin: '∈', notin: '∉', ni: '∋', prod: '∏', sum: '∑', minus: '−', lowast: '∗',
  radic: '√', prop: '∝', infin: '∞', ang: '∠', and: '∧', or: '∨', cap: '∩', cup: '∪', int: '∫', there4: '∴', sim: '∼', cong: '≅', asymp: '≈',
  ne: '≠', equiv: '≡', le: '≤', ge: '≥', sub: '⊂', sup: '⊃', nsub: '⊄', sube: '⊆', supe: '⊇', oplus: '⊕', otimes: '⊗', perp: '⊥', sdot: '⋅',
  loz: '◊', spades: '♠', clubs: '♣', hearts: '♥', diams: '♦', check: '✓', star: '☆', starf: '★', phone: '☎',
  Tab: '\t', NewLine: '\n', excl: '!', num: '#', dollar: '$', percnt: '%', lpar: '(', rpar: ')', ast: '*', plus: '+', comma: ',', period: '.',
  sol: '/', colon: ':', semi: ';', equals: '=', quest: '?', commat: '@', lsqb: '[', lbrack: '[', bsol: '\\', rsqb: ']', rbrack: ']', Hat: '^', lowbar: '_', grave: '`',
  lcub: '{', lbrace: '{', verbar: '|', vert: '|', rcub: '}', rbrace: '}',
  // i18n-ignore
  Gbreve: 'Ğ', gbreve: 'ğ', Idot: 'İ', imath: 'ı', inodot: 'ı', Scedil: 'Ş', scedil: 'ş', Amacr: 'Ā', amacr: 'ā', Cacute: 'Ć', cacute: 'ć', Ccaron: 'Č', ccaron: 'č',
  Dcaron: 'Ď', dcaron: 'ď', Eogon: 'Ę', eogon: 'ę', Ecaron: 'Ě', ecaron: 'ě', Lstrok: 'Ł', lstrok: 'ł', Nacute: 'Ń', nacute: 'ń', Ncaron: 'Ň', ncaron: 'ň',
  Rcaron: 'Ř', rcaron: 'ř', Sacute: 'Ś', sacute: 'ś', Zacute: 'Ź', zacute: 'ź', Zdot: 'Ż', zdot: 'ż', Zcaron: 'Ž', zcaron: 'ž',
};
LATIN1.split(' ').forEach((name, i) => (NAMED[name] = String.fromCharCode(0xa0 + i)));
'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho'.split(' ').forEach((n, i) => {
  NAMED[n] = String.fromCharCode(0x391 + i);
  NAMED[n.toLowerCase()] = String.fromCharCode(0x3b1 + i);
});
'Sigma Tau Upsilon Phi Chi Psi Omega'.split(' ').forEach((n, i) => {
  NAMED[n] = String.fromCharCode(0x3a3 + i);
  NAMED[n.toLowerCase()] = String.fromCharCode(0x3c3 + i);
});
NAMED.sigmaf = 'ς';

// Windows-1252'nin 0x80–0x9F aralığı: eski sayfalar &#150; gibi başvurular kullanır.
const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

export function decodeEntities(text) {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:#(\d{1,8})|#[xX]([\da-fA-F]{1,7})|([A-Za-z][A-Za-z\d]{1,31}));?/g, (m, dec, hex, name) => {
    // Noktalı virgülsüz yazım yalnız eskiden beri geçerli olan birkaç adda çözülür (adreslerdeki "&section=" bozulmasın).
    if (name) return Object.hasOwn(NAMED, name) && (m.endsWith(';') || /^(?:amp|lt|gt|quot|nbsp|copy|reg)$/.test(name)) ? NAMED[name] : m;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    if (code >= 0x80 && code <= 0x9f) return CP1252[code - 0x80];
    if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\ufffd';
    return String.fromCodePoint(code);
  });
}

const isSpace = (c) => c === 32 || (c >= 9 && c <= 13);
const isNameStart = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90);

/**
 * @param {string} source
 * @param {{ xml?: boolean }} [opts] xml: kendini kapatan etiketler geçerlidir, `<p>` kendiliğinden kapanmaz (ENML)
 * @returns {HtmlNode} '#root' düğümü
 */
export function parseHtml(source, { xml = false } = {}) {
  const src = String(source).replace(/\0/g, '');
  /** @type {HtmlNode} */
  const root = { tag: '#root', attrs: {}, children: [], parent: null };
  const stack = [root];
  let node = root;
  const len = src.length;
  // Bulunamayan sınırlayıcılar bir daha aranmaz: kapanmamış binlerce tırnak ya da yorum süreyi karesel yapmasın.
  const missing = new Set();
  const find = (what, from) => {
    if (missing.has(what)) return -1;
    const at = src.indexOf(what, from);
    if (at < 0) missing.add(what);
    return at;
  };
  const addText = (raw, decode = true) => {
    if (!raw) return;
    const text = decode ? decodeEntities(raw) : raw;
    const last = node.children.at(-1);
    if (last && 'text' in last) last.text += text;
    else node.children.push({ text, parent: node });
  };
  const popTo = (i) => {
    stack.length = i;
    node = stack[i - 1];
  };
  /** Yığında yukarı doğru `names`ten birini arar; `stop`taki bir öğeye gelince durur. */
  const openAt = (names, stop) => {
    for (let i = stack.length - 1; i > 0; i--) {
      if (names.has(stack[i].tag)) return i;
      if (stop.has(stack[i].tag)) return -1;
    }
    return -1;
  };
  const implied = (tag) => {
    const close = (names, stop) => {
      const at = openAt(names, stop);
      if (at > 0) popTo(at);
    };
    if (CLOSES_P.has(tag)) close(P, SCOPE);
    if (tag === 'li') close(LI, LIST_STOP);
    else if (tag === 'dt' || tag === 'dd') close(DTDD, DL_STOP);
    else if (tag === 'option' || tag === 'optgroup') close(OPTION, SELECT);
    else if (tag === 'td' || tag === 'th') close(CELL, ROW_STOP);
    else if (tag === 'tr') close(ROW, TABLE);
    else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') close(SECTION, TABLE);
  };

  let at = 0;
  while (at < len) {
    const lt = src.indexOf('<', at);
    if (lt < 0) {
      addText(src.slice(at));
      break;
    }
    if (lt > at) addText(src.slice(at, lt));
    const c = src.charCodeAt(lt + 1);
    if (c === 33 /* ! */) {
      if (src.startsWith('<!--', lt)) {
        const end = find('-->', lt + 4);
        at = end < 0 ? len : end + 3;
      } else if (src.startsWith('<![CDATA[', lt)) {
        const end = find(']]>', lt + 9);
        addText(src.slice(lt + 9, end < 0 ? len : end), false);
        at = end < 0 ? len : end + 3;
      } else {
        // DOCTYPE: iç alt küme (varlık tanımları) okunmaz, atlanır.
        const end = find('>', lt);
        const sub = src.slice(lt, end < 0 ? len : end).indexOf('[');
        const close = sub >= 0 && /^<!doctype/i.test(src.slice(lt, lt + 9)) ? find(']', lt + sub) : -1;
        const stop = close >= 0 ? find('>', close) : end;
        at = stop < 0 ? len : stop + 1;
      }
      continue;
    }
    if (c === 63 /* ? */) {
      const end = find('>', lt);
      at = end < 0 ? len : end + 1;
      continue;
    }
    if (c === 47 /* / */) {
      const end = find('>', lt);
      if (end < 0) break;
      const tag = src.slice(lt + 2, Math.min(end, lt + 80)).trim().split(/[\s/]/)[0].toLowerCase();
      at = end + 1;
      if (!tag) continue;
      if (tag === 'br' && !xml) node.children.push({ tag: 'br', attrs: Object.create(null), children: [], parent: node });
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) {
          popTo(i);
          break;
        }
        // Hücrenin içindeki başıboş bir kapanış tabloyu kapatmasın.
        if (!TABLE_PARTS.has(tag) && (stack[i].tag === 'td' || stack[i].tag === 'th')) break;
      }
      continue;
    }
    if (!isNameStart(c)) {
      addText('<', false);
      at = lt + 1;
      continue;
    }
    // Açılış etiketi
    let i = lt + 1;
    while (i < len && !isSpace(src.charCodeAt(i)) && src[i] !== '>' && src[i] !== '/') i++;
    const tag = src.slice(lt + 1, Math.min(i, lt + 80)).toLowerCase();
    const attrs = Object.create(null);
    let selfClosing = false;
    let count = 0;
    while (i < len) {
      while (i < len && isSpace(src.charCodeAt(i))) i++;
      if (i >= len) break;
      if (src[i] === '>') {
        i++;
        break;
      }
      if (src[i] === '/') {
        selfClosing = src[i + 1] === '>';
        i++;
        continue;
      }
      const from = i;
      i++; // En az bir karakter ilerle ("=" ile başlayan bozuk öznitelikler).
      while (i < len && !isSpace(src.charCodeAt(i)) && src[i] !== '=' && src[i] !== '>' && src[i] !== '/') i++;
      const name = src.slice(from, i).toLowerCase();
      while (i < len && isSpace(src.charCodeAt(i))) i++;
      let value = '';
      if (src[i] === '=') {
        i++;
        while (i < len && isSpace(src.charCodeAt(i))) i++;
        const q = src[i];
        if (q === '"' || q === "'") {
          const end = find(q, i + 1);
          value = src.slice(i + 1, end < 0 ? len : end);
          i = end < 0 ? len : end + 1;
        } else {
          const start = i;
          while (i < len && !isSpace(src.charCodeAt(i)) && src[i] !== '>') i++;
          value = src.slice(start, i);
        }
      }
      if (count++ < 200 && !(name in attrs)) attrs[name] = decodeEntities(value);
    }
    at = i;
    if (!xml) implied(tag);
    /** @type {HtmlNode} */
    const el = { tag, attrs, children: [], parent: node };
    node.children.push(el);
    if (VOID.has(tag) || (selfClosing && (xml || tag.includes('-') || tag === 'path'))) continue;
    if (!xml && RAW.has(tag)) {
      const end = rawEnd(src, tag, at, missing);
      const raw = src.slice(at, end < 0 ? len : end);
      if (raw) el.children.push({ text: tag === 'title' || tag === 'textarea' ? decodeEntities(raw) : raw, parent: el });
      const gt = end < 0 ? -1 : find('>', end);
      at = gt < 0 ? len : gt + 1;
      continue;
    }
    if (stack.length < MAX_DEPTH) {
      stack.push(el);
      node = el;
    }
  }
  return root;
}
const P = new Set(['p']);
const SCOPE = set('table td th caption button object #root');
const LI = new Set(['li']);
const LIST_STOP = set('ul ol menu dir table td th');
const DTDD = set('dt dd');
const DL_STOP = set('dl table td th');
const OPTION = new Set(['option']);
const SELECT = new Set(['select']);
const CELL = set('td th');
const ROW_STOP = set('tr table');
const ROW = new Set(['tr']);
const TABLE = new Set(['table']);
const SECTION = set('thead tbody tfoot');

function rawEnd(src, tag, from, missing) {
  const key = '</' + tag;
  if (missing.has(key)) return -1;
  for (let at = src.indexOf('</', from); at >= 0; at = src.indexOf('</', at + 2)) {
    if (src.slice(at, at + key.length).toLowerCase() === key && !/[\w-]/.test(src[at + key.length] ?? '')) return at;
  }
  missing.add(key);
  return -1;
}

/** Öğe mi (metin düğümü değil)? */
export const isElement = (n) => !!n && 'tag' in n;

/** Bütün alt öğeleri (kendisi hariç) belge sırasıyla gezer. */
export function* descendants(node) {
  for (const c of node.children) {
    if (!isElement(c)) continue;
    yield c;
    yield* descendants(c);
  }
}

/** İlk eşleşen alt öğe; yoksa null. test: etiket adı ya da işlev. */
export function findFirst(node, test) {
  const fn = typeof test === 'string' ? (n) => n.tag === test : test;
  for (const n of descendants(node)) if (fn(n)) return n;
  return null;
}
export function findAll(node, test) {
  const fn = typeof test === 'string' ? (n) => n.tag === test : test;
  return [...descendants(node)].filter(fn);
}

const NO_TEXT = set('script style noscript template');
/** Öğenin düz metni (betik ve stil hariç; boşluklar olduğu gibi). */
export function textOf(node) {
  if (!isElement(node)) return node?.text ?? '';
  if (NO_TEXT.has(node.tag)) return '';
  let out = '';
  for (const c of node.children) out += isElement(c) ? textOf(c) : c.text;
  return out;
}
export const cleanText = (s) => String(s ?? '').replace(/[\s\u00a0]+/g, ' ').trim();

export const hasClass = (node, re) => re.test(node.attrs.class ?? '');

/** Satır içi `style` bildirimleri: { 'font-weight': '700', … } (adlar ve değerler küçük harf). */
export function styleOf(node) {
  const out = Object.create(null);
  for (const part of (node.attrs.style ?? '').slice(0, 4000).split(';')) {
    const i = part.indexOf(':');
    if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim().toLowerCase();
  }
  return out;
}
