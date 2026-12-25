// Onedaisy Note ile dışa aktarılan sitenin betiği (assets/site.js): tema düğmesi, arama, gezinme ağacının durumu
// ve graf sayfasında kaydırma/yakınlaştırma. Site bu betik olmadan da okunur ve gezilir; ağdan hiçbir şey yüklenmez.
(function () {
  'use strict';

  // Türkçe İ/I/ı/i ayrımına duyarsız karşılaştırma anahtarı (uygulamadaki shared/links.js: fold ile aynı).
  function fold(s) {
    return String(s).toLowerCase().replace(/i\u0307/g, 'i').replace(/ı/g, 'i');
  }

  // Dizinde arama (shared/site.js: searchSite ile aynı mantık): her sözcük başlıkta ya da metinde geçmeli.
  function find(index, query, limit) {
    var terms = fold(query || '').split(/\s+/).filter(Boolean);
    var out = [];
    if (!terms.length) return out;
    for (var i = 0; i < index.length; i++) {
      var entry = index[i];
      var title = fold(entry.t);
      var text = fold(entry.x);
      var score = 0;
      var at = -1;
      var ok = true;
      for (var j = 0; j < terms.length; j++) {
        var inTitle = title.indexOf(terms[j]) >= 0;
        var pos = text.indexOf(terms[j]);
        if (!inTitle && pos < 0) {
          ok = false;
          break;
        }
        score += inTitle ? (title === terms[j] ? 100 : 20) : 1;
        if (at < 0 && pos >= 0) at = pos;
      }
      if (!ok) continue;
      var start = Math.max(0, Math.max(0, at) - 40);
      out.push({ t: entry.t, u: entry.u, score: score, snippet: (start ? '…' : '') + entry.x.slice(start, start + 140) });
    }
    out.sort(function (a, b) {
      return b.score - a.score || a.t.localeCompare(b.t, 'tr');
    });
    return out.slice(0, limit || 20);
  }

  // Sınama kancası: betik tarayıcı dışında (node) çalıştırılırsa yalnız saf işlevleri verir.
  if (typeof document === 'undefined') {
    globalThis.__defterSite = { fold: fold, find: find };
    return;
  }

  var doc = document;
  var root = doc.documentElement;
  var store = {
    get: function (key) {
      try {
        return localStorage.getItem('defter-site:' + key);
      } catch (e) {
        return null;
      }
    },
    set: function (key, value) {
      try {
        localStorage.setItem('defter-site:' + key, value);
      } catch (e) {}
    },
  };

  // ----- Tema: sayfa çizilmeden önce uygulanır (betik <head> içinde, ertelenmeden yüklenir). -----
  var saved = store.get('theme');
  if (saved === 'light' || saved === 'dark') root.setAttribute('data-theme', saved);
  function currentTheme() {
    var set = root.getAttribute('data-theme');
    if (set === 'light' || set === 'dark') return set;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }

  function encodePath(p) {
    return p.split('/').map(encodeURIComponent).join('/');
  }

  function el(tag, cls, text) {
    var node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  // Eşleşen sözcükleri <mark> ile sarar (katlanmış metnin uzunluğu değişmediyse).
  function marked(text, terms) {
    var frag = doc.createDocumentFragment();
    var low = fold(text);
    if (low.length !== text.length) {
      frag.appendChild(doc.createTextNode(text));
      return frag;
    }
    var pos = 0;
    while (pos < text.length) {
      var best = -1;
      var len = 0;
      for (var i = 0; i < terms.length; i++) {
        var at = low.indexOf(terms[i], pos);
        if (at >= 0 && (best < 0 || at < best)) {
          best = at;
          len = terms[i].length;
        }
      }
      if (best < 0) break;
      frag.appendChild(doc.createTextNode(text.slice(pos, best)));
      frag.appendChild(el('mark', '', text.slice(best, best + len)));
      pos = best + len;
    }
    frag.appendChild(doc.createTextNode(text.slice(pos)));
    return frag;
  }

  function setupTheme() {
    var btn = doc.querySelector('.theme-toggle');
    if (!btn) return;
    btn.hidden = false;
    btn.addEventListener('click', function () {
      var next = currentTheme() === 'light' ? 'dark' : 'light';
      root.setAttribute('data-theme', next);
      store.set('theme', next);
    });
  }

  function setupSearch() {
    var box = doc.querySelector('.site-search');
    if (!box) return;
    var input = box.querySelector('input');
    var list = box.querySelector('.search-results');
    var base = doc.body.getAttribute('data-root') || '';
    var index = null;
    var loading = null;
    var sel = 0;
    box.hidden = false;

    function load(done) {
      if (index) return done();
      if (loading) return void loading.push(done);
      loading = [done];
      function ready(data) {
        index = data || [];
        var waiting = loading;
        loading = null;
        waiting.forEach(function (fn) {
          fn();
        });
      }
      // file:// altında fetch çalışmaz; dizin aynı içerikli betik dosyasından okunur.
      function viaScript() {
        var s = doc.createElement('script');
        s.src = base + 'assets/search-data.js';
        s.onload = function () {
          ready(window.__defterSearch);
        };
        s.onerror = function () {
          ready([]);
        };
        doc.head.appendChild(s);
      }
      if (location.protocol === 'file:' || !window.fetch) viaScript();
      else {
        fetch(base + 'search.json')
          .then(function (r) {
            if (!r.ok) throw new Error(String(r.status));
            return r.json();
          })
          .then(ready, viaScript);
      }
    }

    function draw() {
      var query = input.value.trim();
      list.textContent = '';
      if (!query) {
        list.hidden = true;
        return;
      }
      var terms = fold(query).split(/\s+/).filter(Boolean);
      var hits = find(index, query, 20);
      sel = Math.min(sel, Math.max(0, hits.length - 1));
      // i18n-ignore: metin dışa aktarırken arayüz diline çevrilir (build.ts).
      if (!hits.length) list.appendChild(el('div', 'search-empty', 'Sonuç yok'));
      hits.forEach(function (hit, i) {
        var a = el('a', 'search-hit' + (i === sel ? ' sel' : ''));
        a.href = base + encodePath(hit.u);
        var title = el('span', 'search-title');
        title.appendChild(marked(hit.t, terms));
        var snip = el('span', 'search-snippet');
        snip.appendChild(marked(hit.snippet, terms));
        a.appendChild(title);
        a.appendChild(snip);
        list.appendChild(a);
      });
      list.hidden = false;
    }

    input.addEventListener('focus', function () {
      load(function () {
        if (input.value.trim()) draw();
      });
    });
    input.addEventListener('input', function () {
      sel = 0;
      load(draw);
    });
    input.addEventListener('keydown', function (e) {
      var hits = list.querySelectorAll('.search-hit');
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!hits.length) return;
        e.preventDefault();
        sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
        draw();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (hits[sel]) location.href = hits[sel].href;
      } else if (e.key === 'Escape') {
        input.value = '';
        draw();
        input.blur();
      }
    });
    doc.addEventListener('click', function (e) {
      if (!box.contains(e.target)) list.hidden = true;
    });
    doc.addEventListener('keydown', function (e) {
      var t = e.target;
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      input.focus();
    });
  }

  // Gezinme ağacı <details> ile katlanır (betik gerekmez); burada yalnız açık klasörler ve kaydırma hatırlanır.
  function setupNav() {
    var nav = doc.querySelector('.site-nav');
    if (!nav) return;
    var open = {};
    try {
      open = JSON.parse(sessionStorage.getItem('defter-site:nav') || '{}') || {};
    } catch (e) {}
    var folders = nav.querySelectorAll('details[data-dir]');
    for (var i = 0; i < folders.length; i++) {
      (function (d) {
        var key = d.getAttribute('data-dir');
        if (open[key] === 1 && !d.open) d.open = true;
        d.addEventListener('toggle', function () {
          open[key] = d.open ? 1 : 0;
          try {
            sessionStorage.setItem('defter-site:nav', JSON.stringify(open));
          } catch (e) {}
        });
      })(folders[i]);
    }
    var current = nav.querySelector('[aria-current]');
    if (current && current.scrollIntoView) {
      var r = current.getBoundingClientRect();
      var n = nav.getBoundingClientRect();
      if (r.top < n.top || r.bottom > n.bottom) current.scrollIntoView({ block: 'center' });
    }
  }

  // Graf sayfası: düğüm konumları dışa aktarılırken hesaplanmıştır; burada kaydırma, yakınlaştırma ve vurgulama var.
  function setupGraph() {
    var svg = doc.querySelector('svg.site-graph');
    if (!svg) return;
    var vb = svg.getAttribute('viewBox').split(/\s+/).map(Number);
    function apply() {
      svg.setAttribute('viewBox', vb.join(' '));
    }
    svg.addEventListener(
      'wheel',
      function (e) {
        e.preventDefault();
        var rect = svg.getBoundingClientRect();
        var k = e.deltaY > 0 ? 1.15 : 1 / 1.15;
        var px = vb[0] + ((e.clientX - rect.left) / rect.width) * vb[2];
        var py = vb[1] + ((e.clientY - rect.top) / rect.height) * vb[3];
        vb = [px - (px - vb[0]) * k, py - (py - vb[1]) * k, vb[2] * k, vb[3] * k];
        apply();
      },
      { passive: false },
    );
    var drag = null;
    svg.addEventListener('mousedown', function (e) {
      if (e.target.closest && e.target.closest('a')) return;
      drag = { x: e.clientX, y: e.clientY, vx: vb[0], vy: vb[1] };
      svg.classList.add('dragging');
    });
    window.addEventListener('mousemove', function (e) {
      if (!drag) return;
      var rect = svg.getBoundingClientRect();
      var scale = Math.max(vb[2] / rect.width, vb[3] / rect.height);
      vb[0] = drag.vx - (e.clientX - drag.x) * scale;
      vb[1] = drag.vy - (e.clientY - drag.y) * scale;
      apply();
    });
    window.addEventListener('mouseup', function () {
      drag = null;
      svg.classList.remove('dragging');
    });
    var nodes = svg.querySelectorAll('.node');
    var edges = svg.querySelectorAll('.edge');
    function light(id) {
      var near = {};
      if (id != null) near[id] = 1;
      for (var i = 0; i < edges.length; i++) {
        var a = edges[i].getAttribute('data-a');
        var b = edges[i].getAttribute('data-b');
        var on = id != null && (a === id || b === id);
        edges[i].classList.toggle('on', on);
        if (on) near[a] = near[b] = 1;
      }
      for (var j = 0; j < nodes.length; j++) nodes[j].classList.toggle('on', id != null && near[nodes[j].getAttribute('data-id')] === 1);
      svg.classList.toggle('focus', id != null);
    }
    for (var i = 0; i < nodes.length; i++) {
      (function (node) {
        node.addEventListener('mouseenter', function () {
          light(node.getAttribute('data-id'));
        });
        node.addEventListener('mouseleave', function () {
          light(null);
        });
      })(nodes[i]);
    }
  }

  function start() {
    setupTheme();
    setupSearch();
    setupNav();
    setupGraph();
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start);
  else start();
})();
