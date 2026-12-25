/* Onedaisy Note uyumluluk testi için elle yazılmış, esbuild çıktısı biçiminde (CommonJS) örnek eklenti. */
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// main.ts
var main_exports = {};
__export(main_exports, {
  default: () => OrnekKomutlar
});
module.exports = __toCommonJS(main_exports);
var import_obsidian = require("obsidian");
var OrnekKomutlar = class extends import_obsidian.Plugin {
  async onload() {
    window.__obKomut = { ticks: 0, clicks: 0, unloaded: false, events: [] };
    const state = window.__obKomut;

    // Şerit ikonu + Notice
    const ribbon = this.addRibbonIcon("dice", "Zar at", (evt) => {
      new import_obsidian.Notice("Zar atıldı: 4");
    });
    ribbon.addClass("ornek-zar");

    // Durum çubuğu
    this.status = this.addStatusBarItem();
    this.status.setText("ob: hazır");
    const update = () => {
      const view = this.app.workspace.getActiveViewOfType(import_obsidian.MarkdownView);
      this.status.setText(view ? `ob: ${view.editor.lineCount()} satır` : "ob: not yok");
    };
    this.registerEvent(this.app.workspace.on("file-open", (file) => {
      state.events.push("file-open:" + (file ? file.path : "null"));
      update();
    }));
    this.registerEvent(this.app.workspace.on("editor-change", (editor, info) => {
      state.events.push("editor-change:" + editor.lineCount());
      update();
    }));
    this.app.workspace.onLayoutReady(() => {
      state.layoutReady = true;
      update();
    });

    // editorCallback + kısayol
    this.addCommand({
      id: "kalin-yap",
      name: "Seçimi kalın yap",
      hotkeys: [{ modifiers: ["Mod", "Alt"], key: "b" }],
      editorCallback: (editor, view) => {
        const sel = editor.getSelection();
        editor.replaceSelection(`**${sel}**`);
        state.lastFile = view.file ? view.file.path : null;
      }
    });
    // checkCallback: yalnız adı "Ana" olan not açıkken kullanılabilir
    this.addCommand({
      id: "yalniz-ana",
      name: "Yalnız Ana notunda",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        const ok = !!file && file.basename === "Ana";
        if (!checking && ok) new import_obsidian.Notice("Ana notundasın");
        return ok;
      }
    });
    // callback + moment
    this.addCommand({
      id: "tarih",
      name: "Bugünün tarihini bildir",
      callback: () => {
        state.date = (0, import_obsidian.moment)().format("YYYY-MM-DD");
        new import_obsidian.Notice("Bugün " + state.date, 2000);
      }
    });
    // Editor API yoklaması
    this.addCommand({
      id: "editor-yokla",
      name: "Editor API yoklaması",
      editorCallback: (editor) => {
        const out = {};
        out.line0 = editor.getLine(0);
        out.lineCount = editor.lineCount();
        out.lastLine = editor.lastLine();
        out.offset = editor.posToOffset({ line: 1, ch: 0 });
        out.pos = editor.offsetToPos(out.offset);
        editor.setCursor({ line: 0, ch: 2 });
        out.cursor = editor.getCursor();
        editor.setSelection({ line: 0, ch: 0 }, { line: 0, ch: 1 });
        out.selection = editor.getSelection();
        out.something = editor.somethingSelected();
        out.selections = editor.listSelections();
        const end = { line: editor.lastLine(), ch: editor.getLine(editor.lastLine()).length };
        editor.replaceRange("\nYOKLAMA-1", end);
        out.range = editor.getRange({ line: editor.lastLine(), ch: 0 }, { line: editor.lastLine(), ch: 7 });
        editor.transaction({
          changes: [
            { from: { line: editor.lastLine(), ch: 0 }, to: { line: editor.lastLine(), ch: 7 }, text: "İŞLEM" },
            { from: { line: editor.lastLine(), ch: 9 }, text: "!" }
          ]
        });
        out.afterTx = editor.getLine(editor.lastLine());
        out.hasCm = !!editor.cm && typeof editor.cm.dispatch === "function";
        out.value = editor.getValue().length;
        out.word = editor.wordAt({ line: 0, ch: 3 });
        state.probe = out;
      }
    });

    // Zamanlayıcı ve DOM olayı: kapatılınca temizlenmeli
    this.registerInterval(window.setInterval(() => state.ticks++, 50));
    this.registerDomEvent(document, "click", () => state.clicks++);
    this.register(() => state.unloaded = true);

    // DOM yardımcıları
    const probe = createDiv({ cls: ["a", "b"], text: "x", attr: { "data-k": "v" } });
    probe.createSpan({ cls: "ic", text: "y" });
    probe.createEl("b", { text: "z" });
    state.dom = {
      html: probe.outerHTML,
      has: probe.hasClass("a"),
      find: !!probe.find(".ic"),
      all: probe.findAll("span,b").length,
      contains: ["x"].contains("x") && "abc".contains("b"),
      last: [1, 2, 3].last(),
      activeDoc: activeDocument === document
    };
    probe.empty();
    state.dom.emptied = probe.childNodes.length === 0;
    state.normalize = (0, import_obsidian.normalizePath)("//a\\b//c/");
    state.platform = import_obsidian.Platform.isDesktop && !import_obsidian.Platform.isMobile;
    state.api = (0, import_obsidian.requireApiVersion)("0.15.0");
    state.yaml = (0, import_obsidian.parseYaml)("a: 1\nb: [x, y]");
  }
  onunload() {
    window.__obKomut.onunload = true;
  }
};
