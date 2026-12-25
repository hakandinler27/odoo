"use strict";
/* Onedaisy Note uyumluluk testi: tsc (CommonJS) çıktısı biçiminde örnek eklenti; CodeMirror paketleri dış bağımlılıktır. */
Object.defineProperty(exports, "__esModule", { value: true });
const obsidian_1 = require("obsidian");
const view_1 = require("@codemirror/view");
const state_1 = require("@codemirror/state");
const language_1 = require("@codemirror/language");
const common_1 = require("@lezer/common");

const VIEW_TYPE = "ornek-gorunum";

// TODO kelimelerini işaretleyen ViewPlugin (Obsidian eklentilerindeki tipik kalıp).
const todoMark = view_1.Decoration.mark({ class: "ob-todo-mark" });
function buildDecorations(view) {
    const builder = new state_1.RangeSetBuilder();
    for (const { from, to } of view.visibleRanges) {
        const text = view.state.doc.sliceString(from, to);
        const re = /\bTODO\b/g;
        let m;
        while ((m = re.exec(text)))
            builder.add(from + m.index, from + m.index + 4, todoMark);
    }
    return builder.finish();
}
const todoPlugin = view_1.ViewPlugin.fromClass(class {
    constructor(view) {
        this.decorations = buildDecorations(view);
        window.__obIslem.cm = {
            tree: (0, language_1.syntaxTree)(view.state).topNode.name,
            isTree: (0, language_1.syntaxTree)(view.state) instanceof common_1.Tree,
            live: view.state.field(obsidian_1.editorLivePreviewField),
            info: !!view.state.field(obsidian_1.editorInfoField).editor,
        };
    }
    update(update) {
        if (update.docChanged || update.viewportChanged)
            this.decorations = buildDecorations(update.view);
    }
}, { decorations: (v) => v.decorations });

class OrnekGorunum extends obsidian_1.ItemView {
    getViewType() { return VIEW_TYPE; }
    getDisplayText() { return "Örnek görünüm"; }
    async onOpen() {
        this.contentEl.empty();
        this.contentEl.createEl("h4", { text: "Not sayısı" });
        this.contentEl.createDiv({ cls: "ornek-gorunum-sayi", text: String(this.app.vault.getMarkdownFiles().length) });
    }
    async onClose() { window.__obIslem.viewClosed = true; }
}

class Rozet extends obsidian_1.MarkdownRenderChild {
    onload() { this.containerEl.createSpan({ cls: "ob-rozet", text: "★" }); window.__obIslem.childLoaded = (window.__obIslem.childLoaded || 0) + 1; }
    onunload() { window.__obIslem.childUnloaded = true; }
}

class OrnekIslem extends obsidian_1.Plugin {
    async onload() {
        const state = window.__obIslem = { events: [], cache: [], post: 0 };
        const { vault, workspace, metadataCache, fileManager } = this.app;

        this.registerEditorExtension(todoPlugin);

        this.registerMarkdownCodeBlockProcessor("sayac", async (source, el, ctx) => {
            const lines = source.split("\n").filter((l) => l.trim());
            const box = el.createDiv({ cls: "sayac-kutu" });
            box.createSpan({ cls: "sayac-satir", text: `Satır: ${lines.length}` });
            box.createSpan({ cls: "sayac-yol", text: ctx.sourcePath });
            const btn = box.createEl("button", { cls: "mod-cta", text: "Artır" });
            let n = 0;
            btn.onClickEvent(() => btn.setText("Artır " + ++n));
            await obsidian_1.MarkdownRenderer.render(this.app, "**kalın** ve [[Ana]]", el.createDiv({ cls: "sayac-md" }), ctx.sourcePath, this);
            ctx.addChild(new Rozet(box));
        });

        this.registerMarkdownPostProcessor((el, ctx) => {
            state.post++;
            state.postPath = ctx.sourcePath;
            for (const link of el.findAll("a.wikilink"))
                link.addClass("ob-post-link");
            for (const code of el.findAll("code")) {
                if (code.getText() === ":kalp:")
                    code.replaceWith(createSpan({ cls: "ob-emoji", text: "♥" }));
            }
        });

        for (const name of ["create", "modify", "delete", "rename"]) {
            this.registerEvent(vault.on(name, (file, oldPath) => state.events.push(name + ":" + file.path + (oldPath ? "<-" + oldPath : ""))));
        }
        this.registerEvent(metadataCache.on("changed", (file, data, cache) => state.cache.push(file.path)));
        this.registerEvent(metadataCache.on("resolved", () => { state.resolved = true; }));

        this.registerView(VIEW_TYPE, (leaf) => new OrnekGorunum(leaf));
        this.addCommand({
            id: "gorunum-ac", name: "Örnek görünümü aç", callback: async () => {
                workspace.detachLeavesOfType(VIEW_TYPE);
                const leaf = workspace.getRightLeaf(false);
                await leaf.setViewState({ type: VIEW_TYPE, active: true });
                workspace.revealLeaf(leaf);
                state.leaves = workspace.getLeavesOfType(VIEW_TYPE).length;
            },
        });

        this.addCommand({
            id: "kasa-turu", name: "Kasa işlemleri turu", callback: async () => {
                const out = state.vault = {};
                try {
                    out.name = vault.getName();
                    out.mdCount = vault.getMarkdownFiles().length;
                    const ana = vault.getAbstractFileByPath("Ana.md");
                    out.ana = ana instanceof obsidian_1.TFile && ana.basename === "Ana" && ana.extension === "md" && ana.parent.isRoot();
                    out.folder = vault.getAbstractFileByPath("Projeler") instanceof obsidian_1.TFolder;
                    out.readAna = (await vault.cachedRead(ana)).split("\n")[0];
                    await vault.createFolder("OB");
                    const file = await vault.create("OB/Yeni.md", "---\ndurum: taslak\n---\n# Yeni\n\nBağlantı: [[Ana]] #ob-etiket\n");
                    out.created = file.path;
                    out.read = await vault.read(file);
                    await vault.modify(file, out.read + "\nikinci satır\n");
                    await vault.append(file, "ek\n");
                    out.processed = await vault.process(file, (data) => data.replace("ikinci", "İKİNCİ"));
                    await fileManager.processFrontMatter(file, (fm) => { fm.durum = "bitti"; fm.sayi = 3; fm.liste = ["a", "b"]; });
                    out.afterFm = await vault.read(file);
                    let threw = false;
                    try { await vault.create("OB/Yeni.md", "x"); } catch (e) { threw = true; }
                    out.duplicateThrows = threw;
                    await sleep(700);
                    const cache = metadataCache.getFileCache(file);
                    out.cache = cache && {
                        fm: cache.frontmatter,
                        headings: (cache.headings || []).map((h) => h.heading),
                        links: (cache.links || []).map((l) => l.link),
                        tags: (0, obsidian_1.getAllTags)(cache),
                    };
                    const dest = metadataCache.getFirstLinkpathDest("Ana", file.path);
                    out.dest = dest ? dest.path : null;
                    out.resolved = metadataCache.resolvedLinks[file.path];
                    out.link = fileManager.generateMarkdownLink(file, "Ana.md");
                    out.parent = fileManager.getNewFileParent("Projeler/Defter Projesi.md").path;
                    await fileManager.renameFile(file, "OB/Taşındı.md");
                    out.renamed = file.path;
                    out.byNewPath = vault.getAbstractFileByPath("OB/Taşındı.md") === file;
                    // adapter
                    const a = vault.adapter;
                    out.exists = await a.exists("Ana.md");
                    out.notExists = await a.exists("yok-böyle-bir-şey.md");
                    await a.mkdir("OB/veri");
                    await a.write("OB/veri/kayit.json", JSON.stringify({ a: 1 }));
                    out.adapterRead = await a.read("OB/veri/kayit.json");
                    out.list = await a.list("OB");
                    const own = this.manifest.dir + "/onbellek.txt";
                    await a.write(own, "kendi klasörüm");
                    out.own = await a.read(own);
                    let escaped = false;
                    try { await a.read("../dışarıda.txt"); } catch (e) { escaped = true; }
                    let other = false;
                    try { await a.read(".obsidian/plugins/ornek-ayarlar/data.json"); } catch (e) { other = true; }
                    let hidden = false;
                    try { await a.write(".defter/hack.json", "{}"); } catch (e) { hidden = true; }
                    out.sandbox = { escaped, other, hidden };
                    await a.remove("OB/veri/kayit.json");
                    out.removed = !(await a.exists("OB/veri/kayit.json"));
                    await vault.delete(file);
                    out.deleted = vault.getAbstractFileByPath("OB/Taşındı.md") === null;
                    out.done = true;
                } catch (e) {
                    out.error = String(e && e.stack || e);
                }
            },
        });

        this.addCommand({
            id: "ag", name: "Ağ isteği dene", callback: async () => {
                const out = state.net = {};
                try {
                    await (0, obsidian_1.requestUrl)({ url: "http://example.com/" });
                } catch (e) { out.httpRejected = String(e.message || e); }
                try {
                    const res = await (0, obsidian_1.requestUrl)({ url: "https://api.github.com/zen", headers: { "User-Agent": "defter-test" } });
                    out.status = res.status;
                    out.text = typeof res.text === "string" && res.text.length > 0;
                } catch (e) { out.httpsError = String(e.message || e); }
                out.done = true;
            },
        });
    }
}
exports.default = OrnekIslem;
