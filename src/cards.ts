// Kart tekrarı: deste listesi, tam ekran çalışma ve istatistikler. Kartların ayrıştırılması ve sırası
// shared/cards.js, zamanlama shared/fsrs.js içindedir; ilerleme `.defter/cards.json` dosyasında durur.
import {
  applyMoves,
  assignKeys,
  type Card,
  clozeMarkdown,
  countCards,
  DEFAULT_DECK,
  deckList,
  deckOf,
  type Entry,
  groupId,
  inDeck,
  MARK_CLOSE,
  MARK_OPEN,
  newLeft,
  nextCard,
  nextLearning,
  normalizeStore,
  type ParsedCard,
  parseCards,
  putEntry,
  stats,
  type Store,
} from '../shared/cards.js';
import { L, lang, locale } from './i18n';
import { dayOf, describeDue, schedule } from '../shared/fsrs.js';
import { noteName } from '../shared/links.js';
import { icon } from './icons';
import { openScreen, type Screen } from './screen';
import './styles/cards.css';
import { h, toast } from './ui';

export interface CardsHost {
  /** Notta kart aranır mı? (şablonlarda aranmaz) */
  accepts(path: string): boolean;
  /** Açık notlardaki kaydedilmemiş değişiklikleri diske yazar. */
  save(): Promise<unknown>;
  render(source: string, path: string): string;
  fill(root: HTMLElement, path: string): Promise<unknown>;
  /** İşlenmiş içerikteki bağlantı/etiket tıklaması. */
  onClick(e: MouseEvent): void;
  open(path: string, line: number): unknown;
}

const NAME = 'cards.json';
const GRADES = [L('Tekrar@@yanıt'), L('Zor'), L('İyi'), L('Kolay')];
const CARDS_ICON = '<rect x="7" y="3" width="13" height="14" rx="2"/><path d="M4 7v12a2 2 0 0 0 2 2h10"/><path d="M11 8h5M11 12h3"/>';
const message = (err: unknown) => String((err as Error)?.message ?? err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
type Note = { path: string; tags: string[] };
/** Adsız destenin kimliği (DEFAULT_DECK) her dilde aynıdır; yalnız görünen adı çevrilir. */
const deckLabel = (name: string, label = name) => (name === DEFAULT_DECK ? L('Genel@@deste') : label);
/** Çevrilmiş cümledeki {0}, {1}… yerlerine öğe koyar. */
const withNodes = (text: string, ...nodes: HTMLElement[]) => text.split(/\{(\d+)\}/).map((part, i) => (i % 2 ? nodes[Number(part)] : part));

export function createCards(host: CardsHost) {
  const api = window.api;
  const isCardNote = (n: Note) => host.accepts(n.path) && n.tags.some((t) => deckOf(t) != null);
  let store: Store = normalizeStore(null) as Store;
  let cards: Card[] = [];
  let screen: Screen | null = null;
  /** Ekrandaki görünümün tuşları ve başka yerden gelen veri değişince yeniden çizimi. */
  let view: { key(e: KeyboardEvent): boolean; refresh(): void } | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  // ---------- Veri ----------

  const readStore = async () => normalizeStore(await api.readData(NAME)) as Store;
  let writing: Promise<unknown> = Promise.resolve();
  /**
   * Değişikliği ekrandaki duruma hemen, dosyaya sırayla uygular. Dosya her seferinde yeniden okunur: başka bir
   * pencerenin ya da eşitlemenin bu arada yazdığı kayıtlar ezilmez. Okunamayan dosyanın üzerine yazılmaz.
   */
  function update(fn: (s: Store) => Store) {
    store = fn(store);
    writing = writing
      .then(async () => api.writeData(NAME, fn(await readStore())))
      .catch((err) => toast(L`Kart ilerlemesi kaydedilemedi: ${message(err)}`, 'error'));
    return writing;
  }

  /** Notları ve kayıtları okur; sorusu düzeltilmiş kartların ilerlemesini yeni metne devreder. */
  async function load() {
    await host.save();
    await writing;
    let complete = true;
    const { notes } = await api.snapshot(); // Az önce kaydedilen etiketler de görülsün.
    const lists = await Promise.all(
      notes
        .filter(isCardNote)
        .sort((a, b) => a.path.localeCompare(b.path, 'tr', { numeric: true }))
        .map(async (n) => {
          try {
            return (parseCards(await api.readNote(n.path)) as ParsedCard[]).map((c) => ({ ...c, path: n.path }));
          } catch {
            complete = false;
            return [];
          }
        }),
    );
    store = await readStore();
    const res = assignKeys(lists.flat(), store.cards, { complete }) as { cards: Card[]; moves: { from: string; to: string }[] };
    cards = res.cards;
    if (res.moves.length) await update((s) => applyMoves(s, res.moves, cards) as Store);
  }

  // ---------- Ekran ----------

  async function open(deck?: string) {
    if (screen) return;
    try {
      await load();
    } catch (err) {
      return toast(L`Kartlar okunamadı: ${message(err)}`, 'error');
    }
    if (screen) return;
    screen = openScreen(
      'cards-screen',
      L('Kart tekrarı'),
      (e) => view?.key(e) ?? false,
      () => {
        clearInterval(timer);
        screen = view = null;
      },
    );
    if (deck != null) review(deck);
    else home('decks');
  }

  function draw(next: NonNullable<typeof view>, ...children: (HTMLElement | null)[]) {
    clearInterval(timer);
    view = next;
    screen!.el.replaceChildren(...children.filter((c) => !!c));
    screen!.el.focus();
  }
  const iconBtn = (name: string, title: string, run: () => void, cls = '') => {
    const btn = h('button', { className: 'icon-btn ' + cls, title, ariaLabel: title, onclick: run });
    btn.append(icon(name));
    return btn;
  };
  const closeBtn = () => iconBtn('x', L('Kapat (Esc)'), () => screen?.close(), 'cards-close');
  const plain = (e: KeyboardEvent) => !e.ctrlKey && !e.metaKey && !e.altKey;

  // ---------- Desteler ve istatistik ----------

  function home(tab: 'decks' | 'stats') {
    const tabs = h('div', { className: 'segmented' });
    for (const [id, label] of [['decks', L('Desteler')], ['stats', L('İstatistik')]] as const) {
      tabs.append(h('button', { className: id === tab ? 'active' : '', onclick: () => home(id) }, label));
    }
    const body = tab === 'decks' ? decksView() : statsView();
    draw(
      {
        refresh: () => home(tab),
        key(e) {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return false;
          const rows = [...body.querySelectorAll<HTMLElement>('.deck-row')];
          if (!rows.length) return false;
          const at = rows.indexOf(document.activeElement as HTMLElement);
          rows[Math.min(Math.max(at + (e.key === 'ArrowDown' ? 1 : -1), 0), rows.length - 1)].focus();
          return true;
        },
      },
      h('header', { className: 'screen-head' }, h('h2', {}, L('Kart tekrarı')), tabs, h('span', { className: 'spacer' }), closeBtn()),
      h('div', { className: 'screen-body' }, body),
    );
    body.querySelector<HTMLElement>('.deck-row')?.focus();
  }

  const count = (n: number, kind: string, title: string) => h('span', { className: `n ${kind}${n ? '' : ' zero'}`, title }, String(n));
  const counts = (c: { new: number; learning: number; due: number }) => [
    count(c.new, 'new', L('Yeni')),
    count(c.learning, 'learning', L('Öğreniliyor')),
    count(c.due, 'due', L('Tekrar@@kart')),
  ];

  function decksView() {
    const now = Date.now();
    if (!cards.length) {
      const code = (text: string) => h('code', {}, text);
      const example = L('#kart/coğrafya\n\nFransa’nın başkenti :: Paris\nköpek ::: dog\n\nSu kaç derecede kaynar?\n?\n100 °C (deniz düzeyinde)\n\nCumhuriyet {{c1::1923}} yılında ilan edildi.');
      return h(
        'div',
        { className: 'cards-page cards-empty' },
        h('p', {}, ...withNodes(L('Bu kasada henüz kart yok. Kartlar notların içinde yazılır; bir nota (ya da başlığa) {0} etiketi koyup şöyle başlayabilirsin:'), code(lang() === 'en' ? '#card' : '#kart'))),
        h('pre', {}, example),
        h('p', { className: 'muted' }, ...withNodes(L('{0} tek yönlü, {1} iki yönlü karttır; {2} satırı soruyu cevaptan ayırır; {3} gizlenecek yeri gösterir.'), code('::'), code(':::'), code('?'), code('{{c1::…}}'))),
      );
    }
    const row = (deck: string, label: string, depth: number, c: ReturnType<typeof countCards>) => {
      const btn = h(
        'button',
        { className: 'deck-row' + (deck ? '' : ' all'), dataset: { deck }, title: L`${c.total} kart@@deste`, onclick: () => review(deck) },
        h('span', { className: 'name' }, label),
        h('span', { className: 'total' }, L`${c.total} kart@@deste`),
        ...counts(c),
      );
      btn.style.setProperty('--depth', String(depth));
      return btn;
    };
    const decks = deckList(cards, store, now);
    const setNumber = (value: string, min: number, max: number, apply: (n: number) => Partial<Store['settings']>) => {
      const n = Number(value.replace(',', '.'));
      if (value.trim() && Number.isFinite(n)) void update((s) => normalizeStore({ ...s, settings: { ...s.settings, ...apply(Math.min(Math.max(n, min), max)) } }) as Store);
      home('decks');
    };
    const perDay = h('input', { type: 'number', min: '0', max: '9999', value: String(store.settings.newPerDay), ariaLabel: L('Günde en çok yeni kart'), className: 'cards-new-limit' });
    perDay.onchange = () => setNumber(perDay.value, 0, 9999, (n) => ({ newPerDay: n }));
    const retention = h('input', { type: 'number', min: '70', max: '97', value: String(Math.round(store.settings.retention * 100)), ariaLabel: L('Hedef hatırlama yüzdesi'), className: 'cards-retention' });
    retention.onchange = () => setNumber(retention.value, 70, 97, (n) => ({ retention: n / 100 }));
    return h(
      'div',
      { className: 'cards-page' },
      h('div', { className: 'deck-head' }, h('span', { className: 'name' }, L('Deste')), h('span', { className: 'n' }, L('Yeni')), h('span', { className: 'n' }, L('Öğren.')), h('span', { className: 'n' }, L('Tekrar@@kart'))),
      row('', L('Tüm desteler'), 0, countCards(cards, store, now)),
      ...decks.map((d) => row(d.name, deckLabel(d.name, d.label!), d.depth, d)),
      h(
        'div',
        { className: 'cards-settings' },
        h('label', { title: L('Bütün desteler için toplam; bugün başlananlar sayılır.') }, L('Günde en çok yeni kart'), perDay),
        h('label', { title: L('Kart, hatırlama olasılığın bu orana inince sorulur. Yükseltmek aralıkları kısaltır, günlük yükü artırır.') }, L('Hedef hatırlama (%)'), retention),
      ),
    );
  }

  const dateLabel = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(day + 'T12:00:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short', ...opts });
  const dayLabel = (day: string) => dateLabel(day, { weekday: 'short' });

  /** Tek serili sütun grafik; değerler üzerine gelince (ya da odaklanınca) ve tabloda okunur. */
  function bars(title: string, tip: (day: string, n: number) => string, data: { day: string; n: number }[]) {
    const max = Math.max(1, ...data.map((d) => d.n));
    const plot = h('div', { className: 'bars' });
    for (const d of data) {
      const text = tip(dayLabel(d.day), d.n);
      const bar = h('div', { className: 'bar' + (d.n ? '' : ' zero') });
      bar.style.height = `${(d.n / max) * 100}%`;
      plot.append(h('div', { className: 'slot', tabIndex: 0, ariaLabel: text, dataset: { tip: text } }, bar));
    }
    return h(
      'section',
      { className: 'chart' },
      h('h3', {}, title, h('span', { className: 'max' }, L`en çok ${Math.max(0, ...data.map((d) => d.n))}`)),
      plot,
      h('div', { className: 'axis' }, h('span', {}, dateLabel(data[0].day, {})), h('span', {}, dateLabel(data.at(-1)!.day, {}))),
      h('details', {}, h('summary', {}, L('Tablo')), h('table', {}, ...data.filter((d) => d.n).map((d) => h('tr', {}, h('td', {}, dayLabel(d.day)), h('td', {}, String(d.n)))))),
    );
  }

  function statsView() {
    const s = stats(cards, store, Date.now());
    const tile = (value: string, label: string, title = '') => h('div', { className: 'tile', title }, h('div', { className: 'value' }, value), h('div', { className: 'label' }, label));
    return h(
      'div',
      { className: 'cards-page cards-stats' },
      h(
        'div',
        { className: 'tiles' },
        tile(String(s.today), L('bugünkü yanıt')),
        tile(s.success == null ? '–' : L`%${Math.round(s.success * 100)}`, L('başarı (30 gün)'), L('“Tekrar” dışındaki yanıtların oranı')),
        tile(String(s.streak), L('gün üst üste')),
        tile(String(cards.length), L('kart@@sayı', cards.length)),
      ),
      h(
        'div',
        { className: 'tiles' },
        tile(String(s.stages.new), L('yeni')),
        tile(String(s.stages.learning), L('öğreniliyor')),
        tile(String(s.stages.young), L('genç'), L('Aralığı 21 günden kısa')),
        tile(String(s.stages.mature), L('olgun'), L('Aralığı en az 21 gün')),
      ),
      bars(L('Son 30 günün yanıtları'), (day, n) => L`${day}: ${n} yanıt`, s.history),
      bars(L('Gelecek 14 günün tekrarları'), (day, n) => L`${day}: ${n} kart`, s.forecast),
    );
  }

  // ---------- Çalışma ----------

  function review(deck: string) {
    const mine = cards.filter((c) => inDeck(c, deck)) as Card[];
    /** Geri alınabilen yanıtlar (bu oturumda). */
    const done: { card: Card; before: Entry | null; day: string; again: boolean }[] = [];
    let recent: string[] = [];
    let current: Card | null = null;
    let revealed = false;

    const contentEl = h('div', { className: 'card-content markdown' });
    contentEl.addEventListener('click', (e) => {
      const link = (e.target as HTMLElement).closest<HTMLElement>('a, .tag');
      if (!link) return e.target instanceof HTMLInputElement ? host.onClick(e) : undefined;
      const outside = /^(https?|mailto):/i.test(link.getAttribute('href') ?? '') || (link.getAttribute('href') ?? '').startsWith('#');
      host.onClick(e);
      if (!outside) screen?.close(); // Kasa içi bağlantı arkada açılır; görünsün.
    });
    const scroll = h('div', { className: 'card-scroll' }, contentEl);
    const status = h('div', { className: 'card-counts' });
    const foot = h('footer', { className: 'card-foot' });
    const undoBtn = iconBtn('reset', L('Son yanıtı geri al (Ctrl+Z)'), () => undo(), 'card-undo');
    const sourceBtn = iconBtn('arrow-right', L('Kaynak nota git (K)'), () => source(), 'card-source');

    const fragment = (md: string, path: string) => {
      const el = h('div', { className: 'card-part', dataset: { path } });
      el.innerHTML = host.render(md, path);
      markClozes(el, revealed);
      void host.fill(el, path);
      return el;
    };

    function show() {
      const now = Date.now();
      clearInterval(timer);
      undoBtn.disabled = !done.length;
      sourceBtn.disabled = !current;
      const c = countCards(mine, store, now);
      status.replaceChildren(...counts(c));
      if (!current) return finished();
      const entry = store.cards[current.key];
      status.querySelector(!entry ? '.new' : entry.st === 'review' ? '.due' : '.learning')?.classList.add('now');
      const { path } = current;
      if (current.kind === 'cloze') contentEl.replaceChildren(fragment(clozeMarkdown(current.front, current.cloze!, revealed), path));
      else if (!revealed) contentEl.replaceChildren(fragment(current.front, path));
      else {
        const answer = fragment(current.back, path);
        answer.classList.add('card-answer');
        contentEl.replaceChildren(contentEl.firstElementChild!, answer);
        requestAnimationFrame(() => answer.scrollIntoView({ block: 'nearest' }));
      }
      if (!revealed) {
        scroll.scrollTop = 0;
        foot.replaceChildren(h('button', { className: 'primary card-reveal', onclick: () => reveal() }, L('Cevabı göster'), h('kbd', {}, L('Boşluk'))));
      } else {
        const options = { retention: store.settings.retention, seed: current.key };
        foot.replaceChildren(
          ...GRADES.map((label, i) =>
            h(
              'button',
              { className: `grade g${i + 1}`, dataset: { grade: String(i + 1) }, onclick: () => grade(i + 1) },
              h('span', { className: 'when' }, describeDue(schedule(store.cards[current!.key], i + 1, now, options), now)),
              h('span', { className: 'label' }, label, h('kbd', {}, String(i + 1))),
            ),
          ),
        );
      }
      screen!.el.focus();
    }

    function finished() {
      const now = Date.now();
      const later = nextLearning(mine, store);
      const fresh = countCards(mine, store, now).fresh;
      const lines = [
        done.length ? L`Bu oturumda ${done.length} yanıt verdin.` : mine.length ? L('Şu an sorulacak kart yok.') : L('Bu destede kart yok.'),
        later != null && dayOf(later) === dayOf(now) ? L`Öğrenmekte olduğun bir kart ${describeDue({ st: 'learn', due: new Date(later).toISOString() } as Entry, now)} sonra yeniden gelecek.` : '',
        fresh && !newLeft(store, now) ? L`Günlük yeni kart sınırı doldu; ${fresh} yeni kart sırada bekliyor.` : '',
      ];
      contentEl.replaceChildren(h('div', { className: 'card-done' }, h('h2', {}, done.length ? L('Bugünlük bu kadar') : L('Her şey güncel')), ...lines.filter(Boolean).map((l) => h('p', {}, l))));
      foot.replaceChildren(h('button', { className: 'primary', onclick: () => home('decks') }, L('Destelere dön')));
      // Bekleyen öğrenme kartının zamanı gelince kendiliğinden sorulur.
      timer = setInterval(() => nextCard(mine, store, Date.now(), recent) && advance(), 15_000);
      screen!.el.focus();
    }

    function advance() {
      current = nextCard(mine, store, Date.now(), recent) as Card | null;
      revealed = false;
      show();
    }
    function reveal() {
      if (!current || revealed) return;
      revealed = true;
      show();
    }
    function grade(g: number) {
      if (!current || !revealed) return;
      const card = current;
      const now = Date.now();
      const day = dayOf(now);
      const before = store.cards[card.key] ?? null;
      const next = { ...schedule(before, g, now, { retention: store.settings.retention, seed: card.key }), b: card.backHash, q: card.excerpt };
      done.push({ card, before, day, again: g === 1 });
      void update((s) => putEntry(s, card.key, next, day, { again: g === 1 }) as Store);
      recent = [groupId(card), ...recent].slice(0, 3);
      advance();
    }
    function undo() {
      const last = done.pop();
      if (!last) return;
      void update((s) => putEntry(s, last.card.key, last.before, last.day, { again: last.again, undo: true }) as Store);
      recent.shift();
      current = last.card;
      revealed = false;
      show();
    }
    function source() {
      if (!current) return;
      const { path, line } = current;
      screen?.close();
      void host.open(path, line);
    }

    draw(
      {
        refresh: () => show(),
        key(e) {
          if (e.key === 'Escape') return home('decks'), true;
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') return undo(), true;
          if (!plain(e) || e.repeat) return false;
          if (e.key === ' ' || e.key === 'Enter') {
            // Odak bir düğmedeyse (Tab ile gezinme) düğmenin kendisi çalışsın.
            if ((document.activeElement as HTMLElement | null)?.closest('button, a')) return false;
            if (!current) return home('decks'), true;
            return reveal(), true;
          }
          if (/^[1-4]$/.test(e.key) && revealed) return grade(Number(e.key)), true;
          if (e.key.toLowerCase() === 'k') return source(), true;
          return false;
        },
      },
      h(
        'header',
        { className: 'screen-head' },
        iconBtn('arrow-left', L('Desteler (Esc)'), () => home('decks')),
        h('h2', {}, deck ? deckLabel(deck) : L('Tüm desteler')),
        status,
        h('span', { className: 'spacer' }),
        undoBtn,
        sourceBtn,
        closeBtn(),
      ),
      scroll,
      foot,
    );
    advance();
  }

  // ---------- Bağlantılar ----------

  // Şerit düğmesi yalnız kasada kart etiketi varken görünür.
  const button = h('button', { id: 'cards-btn', className: 'icon-btn', title: L('Kart tekrarı'), hidden: true, onclick: () => void open() });
  button.append(icon('', 16));
  button.querySelector('svg')!.innerHTML = CARDS_ICON;
  document.getElementById('graph-btn')?.after(button);

  return {
    commands: [{ id: 'cards', label: L('Kart tekrarı: desteleri aç'), run: () => open() }],
    /** Kasa indeksi yenilendi. */
    vaultChanged: (notes: Note[]) => void (button.hidden = !notes.some(isCardNote)),
    /** cards.json dışarıdan (başka pencere, eşitleme) değişti. */
    async reload() {
      if (!screen) return;
      await writing;
      store = await readStore().catch(() => store);
      view?.refresh();
    },
  };
}

/** İşlenmiş içerikteki boşluk işaretlerini `<span class="cloze">` yapar. */
function markClozes(root: HTMLElement, revealed: boolean) {
  for (;;) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let start: Text | null = null;
    let end: Text | null = null;
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      if (!start && n.data.includes(MARK_OPEN)) start = n;
      if (start && n.data.includes(MARK_CLOSE)) {
        end = n;
        break;
      }
    }
    if (!start || !end) break;
    const range = document.createRange();
    range.setStart(start, start.data.indexOf(MARK_OPEN));
    range.setEnd(end, end.data.indexOf(MARK_CLOSE) + 1);
    const span = h('span', { className: 'cloze' + (revealed ? ' shown' : '') });
    span.append(range.extractContents());
    range.insertNode(span);
    const inner = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
    for (let n = inner.nextNode() as Text | null; n; n = inner.nextNode() as Text | null) n.data = n.data.replace(MARK_OPEN, '').replace(MARK_CLOSE, '');
  }
}
