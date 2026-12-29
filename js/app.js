/* The screen: queue on the left, details in the middle, matches on the right. */
(function () {
  'use strict';
  const R = window.Tomewright, U = R.util, O = R.opf, P = R.repair, S = R.sources;
  const $ = (id) => document.getElementById(id);
  const main = $('main');

  /* Build DOM nodes. Text always goes in as text, never as HTML. */
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const k in props || {}) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = v;
      else if (k === 'value') e.value = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...kids.flat(9).filter((x) => x != null && x !== false));
    return e;
  }
  const btn = (label, onclick, cls, extra) => h('button', Object.assign({ type: 'button', class: cls || 'btn', onclick }, extra), label);

  /* ---------- state ---------- */
  const books = [];
  let current = null, nextId = 1, pendingClip = null, busySaving = false;
  const prefs = { theme: 'dark', naming: 'author', amazon: 'www.amazon.com', auto: true, fillOnly: false, googleKey: '', country: 'us', off: {} };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem('tomewright') || '{}')); } catch (e) { /* storage unavailable */ }
  const keepPrefs = () => { document.documentElement.dataset.theme = prefs.theme; Object.assign(S.settings, { googleKey: prefs.googleKey, country: prefs.country, off: prefs.off }); try { localStorage.setItem('tomewright', JSON.stringify(prefs)); } catch (e) { /* fine */ } };
  keepPrefs();

  const STATUS = { waiting: 'Waiting', reading: 'Checking', searching: 'Searching', todo: 'Needs a look', matched: 'Matched', done: 'Fixed', dead: 'Can’t be fixed' };
  const BAD_TITLE = /^(untitled|unknown|title|book|document\d*|microsoft word.*|.*\.(docx?|indd|epub|html?|rtf|pdf)|\[?no title\]?)$/i;
  const BAD_AUTHOR = /^(unknown( author)?|author|administrator|admin|user|calibre|anonymous user|n\/?a|various artists)$/i;

  let toastT;
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 5000); }

  /* ---------- queue ---------- */
  function add(fileList) {
    const files = [...fileList].filter((f) => /\.(epub|zip)$/i.test(f.name) || f.type === 'application/epub+zip');
    const skipped = fileList.length - files.length;
    let known = 0;
    for (const file of files) {
      if (books.some((b) => b.file.name === file.name && b.file.size === file.size && b.file.lastModified === file.lastModified)) { known++; continue; }
      books.push({ id: nextId++, file, status: 'waiting', meta: O.blank(), orig: O.blank(), from: {}, alt: {}, issues: [], list: [], state: {}, covers: [] });
    }
    if (!files.length) toast('No ePub files in that selection.');
    else if (skipped) toast(skipped + (skipped === 1 ? ' file was' : ' files were') + ' skipped because they are not ePubs.');
    else if (known) toast(known + (known === 1 ? ' book is' : ' books are') + ' already in the list.');
    render();
    work();
  }

  let working = false;
  async function work() {
    if (working) return;
    working = true;
    let b;
    while ((b = books.find((x) => x.status === 'waiting'))) {
      b.status = 'reading'; renderQueue();
      await read(b);
      if (!current || current.status === 'dead') { const c = books.find((x) => x.status !== 'dead' && x.status !== 'waiting'); if (c) current = c; }
      render();
    }
    working = false;
    match();
  }
  let matching = false;
  async function match(force) {
    if (matching || !(prefs.auto || force)) return;
    matching = true;
    const wants = (x) => x.status === 'todo' && !x.searched;
    let b;
    while ((b = (current && wants(current) && current) || books.find(wants))) {
      await search(b, true);
      if (books.some((x) => x.status === 'waiting')) break;
    }
    matching = false;
    if (books.some((x) => x.status === 'waiting')) work();
  }

  /* One click: ask every source, take the best match, fill in every detail. */
  async function find(b) {
    b.chosen = null;
    await search(b, 'click');
    if (current !== b) return;
    if (!b.chosen) toast(b.list.length ? 'No sure match. Pick the right one from the list.' : 'Nothing found. Check the title, or look on Amazon.');
  }
  function findAll() {
    books.forEach((b) => { if (b.status === 'todo') b.searched = false; });
    renderQueue(); match(true);
  }

  async function read(b) {
    const k = await P.open(b.file);
    b.issues = k.issues;
    if (k.dead) { b.status = 'dead'; b.dead = k.dead; return; }
    b.orig = k.meta; b.meta = Object.assign({}, k.meta); b.excerpt = k.excerpt; b.v3 = k.v3; b.clues = k.clues;
    if (k.cover) { const d = k.data(k.cover); if (d && d.length) { b.coverUrl = URL.createObjectURL(new Blob([d], { type: k.byPath.get(k.cover).getAttribute('media-type') })); } }
    const m = b.meta, set = (f, v, src) => { if (v && v !== m[f]) { m[f] = v; b.from[f] = src; } };
    const fn = U.fromFilename(b.file.name);
    b.fileGuess = fn;
    if (k.madeTitle || !m.title || BAD_TITLE.test(m.title) || (/_/.test(m.title) && !/\s/.test(m.title))) { b.weakTitle = true; set('title', fn.title, 'the file name'); }
    if (!m.authors || BAD_AUTHOR.test(m.authors)) { b.weakAuthor = true; m.authors = ''; m.authorSort = ''; set('authors', fn.authors.join(' & '), 'the file name'); }
    const tp = U.parseSeries(m.title);
    if (tp && tp.sure && /[(\[]/.test(m.title) && tp.title && tp.title !== m.title) { if (!m.series) { set('series', tp.series, 'the old title'); set('index', tp.index, 'the old title'); } set('title', tp.title, 'the old title, without the series note'); }
    if (!m.series) { const p = tp; if (p && p.series) { set('series', p.series, 'the title'); set('index', p.index, 'the title'); } else if (fn.series) { set('series', fn.series, 'the file name'); set('index', fn.index, 'the file name'); } }
    set('isbn', m.isbn || k.clues.isbns[0] || fn.isbn, 'the copyright page');
    if (!m.rights) set('rights', k.clues.rights, 'the copyright page');
    if (!m.publisher) set('publisher', k.clues.publisher, 'the copyright page');
    if (!m.date) set('date', k.clues.year, 'the copyright page');
    sorts(b);
    b.status = 'todo';
  }

  /* Keep the sort fields in step unless the person typed their own. */
  function sorts(b, old) {
    const m = b.meta, lang = m.language || 'en';
    const ts = (t) => U.titleSort(t, lang), as = (a) => U.splitAuthors(a).map(U.authorSort).join(' & ');
    if (m.title && (!m.titleSort || (old && m.titleSort === ts(old.title)) || (b.from.title && b.from.titleSort !== 'you' && m.titleSort === b.orig.titleSort))) { const v = ts(m.title); if (v !== m.titleSort) { m.titleSort = v; b.from.titleSort = 'the title'; } }
    if (m.authors && (!m.authorSort || (old && m.authorSort === as(old.authors)) || (b.from.authors && b.from.authorSort !== 'you' && m.authorSort === b.orig.authorSort))) { const v = as(m.authors); if (v !== m.authorSort) { m.authorSort = v; b.from.authorSort = 'the author names'; } }
  }

  /* ---------- searching and applying matches ---------- */
  const queryFor = (b) => ({ title: U.searchTitle(b.meta.title), author: U.splitAuthors(b.meta.authors)[0] || '', isbn: b.meta.isbn });
  async function search(b, auto, custom) {
    const m = b.meta, qy = custom || queryFor(b);
    b.query = Object.assign({}, qy);
    qy.fullTitle = custom ? custom.title : m.title; qy.allAuthors = custom ? custom.author : m.authors; qy.language = m.language; qy.publisher = m.publisher; qy.tags = m.tags;
    qy.index = custom && custom.title !== queryFor(b).title ? '' : m.index;
    const was = b.status === 'searching' ? 'todo' : b.status;
    b.searched = true; b.status = 'searching'; b.token = {}; const token = b.token;
    const clips = b.list.filter((c) => c.clipped);
    b.list = clips; b.state = {};
    const show = () => { renderQueue(); if (current === b) renderMatches(); };
    if (!qy.title && !qy.isbn) { b.status = was; show(); return; }
    show(); if (current === b) renderDetail();
    let r = await S.search(qy, (list, state) => { if (b.token !== token) return; b.list = clips.concat(list); b.state = state; if (current === b) renderMatches(); });
    if (b.token !== token) return;
    // An ISBN picked up from the text can belong to another book in the series.
    if (auto && qy.isbn && !(r.list[0] && r.list[0].score >= 0.85) && qy.title) {
      r = await S.search(Object.assign({}, qy, { isbn: '' }), null);
      if (b.token !== token) return;
      b.list = clips.concat(r.list);
    }
    b.status = was;
    if (auto && b.list[0] && b.list[0].score >= (auto === 'click' ? 0.7 : 0.88)) await apply(b, b.list[0], auto !== 'click');
    show();
    if (current === b) renderDetail();
  }

  async function apply(b, c, auto) {
    b.applying = c; if (current === b) renderMatches();
    const x = await S.combine(c, b.list);
    const m = b.meta, old = Object.assign({}, m);
    b.alt = {};
    const inferred = (k) => b.from[k] && b.from[k] !== 'you';
    const eq = (a, z) => U.norm(a) === U.norm(z);
    for (const k in x.values) {
      const cur = m[k], val = x.values[k], src = x.from[k];
      if (!val || val === cur) continue;
      let use;
      if (b.from[k] === 'you') use = false;
      else if (!cur) use = true;
      else if (x.weak[k] && !inferred(k)) use = false;
      else if (k === 'tags') { const seen = new Set(), t = cur.split(/\s*,\s*/).concat(val.split(', ')).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).join(', '); if (t !== cur) { m.tags = t; b.from.tags = src; } continue; }
      else if (k === 'ids') { const kinds = new Set(cur.split(', ').map((s) => s.split(':')[0])); const t = [cur, ...val.split(', ').filter((s) => !kinds.has(s.split(':')[0]))].filter(Boolean).join(', '); if (t !== cur) { m.ids = t; b.from.ids = src; } continue; }
      else if (prefs.fillOnly && !inferred(k)) use = false;
      else if (k === 'title') use = b.weakTitle ? !U.norm(cur).startsWith(U.norm(val)) || cur === cur.toLowerCase() : !U.norm(cur).startsWith(U.norm(val)) || (eq(cur, val) && (cur === cur.toLowerCase() || cur === cur.toUpperCase()));
      else if (k === 'authors') { const have = U.splitAuthors(cur).map(U.norm); use = !U.splitAuthors(val).every((a) => have.includes(U.norm(a))) || cur === cur.toLowerCase(); }
      else if (k === 'series') use = src !== 'the title' && (!eq(cur, val) || inferred(k));
      else if (k === 'index') use = src !== 'the title' && (inferred(k) || b.from.series === src);
      else if (k === 'date') use = !cur.startsWith(val) && (inferred(k) || val.startsWith(cur));
      else if (k === 'description') use = cur.length < 120 && val.length > cur.length;
      else if (k === 'isbn') use = !U.isbn13(cur);
      else use = !!inferred(k); // publisher, language, pages, rating: the file's own value stays, the other is offered
      if (use && k === 'subtitle' && U.norm(m.title).includes(U.norm(val))) use = false;
      if (use) { m[k] = val; b.from[k] = src; } else if (!eq(cur, val) && val) b.alt[k] = { value: val, source: src };
    }
    if (m.subtitle && b.from.subtitle && U.norm(m.title).includes(U.norm(m.subtitle))) { m.subtitle = b.orig.subtitle; delete b.from.subtitle; }
    if (!m.series) { const p = U.parseSeries(m.title); if (p && p.series) { m.series = p.series; m.index = p.index; b.from.series = b.from.index = 'the title'; } }
    sorts(b, old);
    b.covers = [...new Set(x.covers.concat(m.asin ? [S.amazonCover(m.asin)] : []))];
    b.chosen = c; b.applying = null;
    if (b.status !== 'done') b.status = 'matched';
    if (!b.coverUrl && !b.newCover) for (const u of b.covers) { const cv = await S.cover(u); if (cv) { useCover(b, cv); break; } }
    renderQueue();
    if (current === b) { renderDetail(); renderMatches(); }
    if (!auto) toast('Details filled in from ' + c.source + '. Changes are marked; undo any you don’t want.');
  }
  function useCover(b, cv) {
    if (b.newCover) URL.revokeObjectURL(b.newCover.show);
    b.newCover = cv && { data: cv.data, w: cv.w, h: cv.h, url: cv.url, show: URL.createObjectURL(new Blob([cv.data])) };
  }

  /* ---------- finishing ---------- */
  const open = (b) => b.status === 'todo' || b.status === 'matched' || b.status === 'searching';
  function finish(b) {
    if (!b.meta.title.trim()) { toast('Give the book a title first.'); return; }
    b.status = 'done'; b.token = {}; b.saved = false;
    const i = books.indexOf(b), rest = books.slice(i + 1).concat(books.slice(0, i));
    const n = rest.find((x) => x.status === 'todo' || x.status === 'matched' || x.status === 'searching');
    if (n) { select(n); } else { render(); toast('That was the last one. Your books are ready to download.'); }
  }
  function select(b) {
    current = b; render();
    const s = document.querySelector('.spine[aria-current]'); if (s) s.scrollIntoView({ block: 'nearest' });
    const d = document.querySelector('.detail'); if (d && innerWidth < 900) d.scrollIntoView(); else if (d) d.scrollTop = 0;
    if (!b.searched && b.status === 'todo') match();
  }

  const safe = (s) => U.squash(String(s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')).replace(/^\.+|[. ]+$/g, '').slice(0, 110) || 'Untitled';
  function nameFor(b, folders) {
    const m = b.meta;
    if (prefs.naming === 'original') return b.file.name.replace(/(\.epub)?\.zip$/i, '').replace(/\.epub$/i, '') + '.epub';
    if (prefs.naming === 'series' && m.series) {
      const n = m.index ? String(m.index).replace(/^\d+/, (d) => d.padStart(2, '0')) : '';
      const extra = U.norm(m.title).startsWith(U.norm(m.series)) ? '' : ' - ' + m.title;
      return (folders ? safe(m.series) + '/' : '') + safe(m.series + (n ? ' - ' + n : '') + extra) + '.epub';
    }
    const a = U.splitAuthors(m.authors);
    const f = safe(m.title + (a.length ? ' - ' + a.slice(0, 2).join(' & ') : '')) + '.epub';
    return prefs.naming === 'series' && folders ? safe(m.title) + '/' + f : f;
  }
  async function buildOne(b) {
    const k = await P.open(b.file);
    if (k.dead) throw new Error(k.dead);
    return P.build(k, b.meta, b.newCover && b.newCover.data);
  }
  function saveBlob(blob, name) { const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }

  async function download(list, toFolder) {
    if (busySaving || !list.length) return;
    let dir = null;
    if (toFolder) { try { dir = await window.showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { return; } }
    busySaving = true;
    const failed = [], used = new Set();
    const unique = (n) => { let r = n, i = 2; while (used.has(r.toLowerCase())) r = n.replace(/\.epub$/, ' (' + i++ + ').epub'); used.add(r.toLowerCase()); return r; };
    let batch = [], size = 0, part = 1, ok = 0;
    const flush = async (last) => { if (!batch.length) return; saveBlob(await R.zip.bundle(batch), last && part === 1 ? 'Fixed ePubs.zip' : 'Fixed ePubs ' + part++ + '.zip'); batch = []; size = 0; };
    for (const b of list) {
      $('tally').textContent = 'Writing ' + (list.indexOf(b) + 1) + ' of ' + list.length;
      try {
        const blob = await buildOne(b);
        if (dir) {
          const path = unique(nameFor(b, true)).split('/');
          let d = dir; for (const p of path.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
          let name = path[path.length - 1], i = 1; // never write over a file that is already there
          for (;;) { try { await d.getFileHandle(name); name = path[path.length - 1].replace(/\.epub$/, i++ === 1 ? ' (fixed).epub' : ' (fixed ' + i + ').epub'); } catch (e) { break; } }
          const w = await (await d.getFileHandle(name, { create: true })).createWritable(); await w.write(blob); await w.close();
        } else if (list.length === 1) saveBlob(blob, nameFor(b, false));
        else { if (size + blob.size > 1.5e9) await flush(false); batch.push({ name: unique(nameFor(b, true)), blob }); size += blob.size; }
        b.saved = true; ok++;
      } catch (e) { console.error(e); failed.push(b.file.name); }
      await U.sleep(0);
    }
    if (!dir && list.length > 1) await flush(true);
    busySaving = false; render();
    toast(failed.length ? 'Could not write ' + failed.join(', ') + '. The other ' + ok + ' are done.' : ok + (ok === 1 ? ' book ' : ' books ') + (dir ? 'saved to the folder.' : 'downloaded.'));
  }

  /* ---------- drawing ---------- */
  // Plain text, so nothing is loaded from Ko-fi unless someone follows the link.
  const donate = () => h('a', { class: 'donate', href: 'https://ko-fi.com/christianjameswatkins', target: '_blank', rel: 'noopener noreferrer' }, 'Support Tomewright on Ko-fi');

  function render() {
    document.body.classList.toggle('empty', !books.length);
    if (!books.length) { main.replaceChildren(welcome()); renderTop(); return; }
    if (!main.querySelector('.queue')) main.replaceChildren(h('nav', { class: 'queue', 'aria-label': 'Books' }), h('section', { class: 'detail', 'aria-label': 'Book details' }), h('aside', { class: 'matches', 'aria-label': 'Matches' }));
    if (!current) current = books[0];
    renderQueue(); renderDetail(); renderMatches();
  }

  function renderTop() {
    const done = books.filter((b) => b.status === 'done'), left = books.filter(open).length, dead = books.filter((b) => b.status === 'dead').length;
    if (!busySaving) $('tally').textContent = books.length ? [done.length + ' of ' + books.length + ' fixed', dead ? dead + ' can’t be fixed' : ''].filter(Boolean).join(', ') : '';
    const ready = books.filter((b) => b.status === 'matched');
    $('topActions').replaceChildren(...[...(books.length ? [
      btn('Add books', () => $('picker').click()),
      books.some((b) => b.status === 'todo') ? btn('Find all details', findAll) : null,
      ready.length > 1 ? btn('Accept all ' + ready.length + ' matched', () => { ready.forEach((b) => { b.status = 'done'; }); render(); toast(ready.length + ' books marked as fixed.'); }) : null,
      window.showDirectoryPicker && done.length > 1 ? btn('Save to a folder', () => download(done, true)) : null,
      btn(done.length ? 'Download ' + done.length + ' fixed' : 'Download fixed', () => download(done, false), 'btn main', { disabled: !done.length }),
    ].filter(Boolean) : []), books.length ? null : btn(prefs.theme === 'dark' ? 'Light theme' : 'Dark theme', () => { prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark'; keepPrefs(); renderTop(); }), btn('Settings', settings)].filter(Boolean));
    document.documentElement.style.setProperty('--top', document.querySelector('.top').offsetHeight + 'px');
  }

  function renderQueue() {
    const q = main.querySelector('.queue');
    if (!q) return;
    const top = q.scrollTop;
    q.replaceChildren(h('ol', { class: 'pile' }, books.map((b) => {
      const gaps = b.status === 'todo' || b.status === 'matched' ? missing(b).length : 0;
      const note = b.status === 'done' && b.saved ? 'Downloaded' : STATUS[b.status] + (gaps ? ', ' + gaps + ' empty' : '');
      return h('li', null, h('button', { type: 'button', class: 'spine ' + b.status, 'aria-current': b === current ? 'true' : null, onclick: () => select(b) },
        h('span', { class: 'spine-title' }, b.meta.title || b.file.name),
        h('span', { class: 'spine-sub' }, [b.meta.series && b.meta.index ? b.meta.series + ' ' + b.meta.index : b.meta.authors || (b.meta.title ? '' : ''), note].filter(Boolean).map((t, i) => h('span', { class: i || !(b.meta.series && b.meta.index) && !b.meta.authors ? 'spine-note' : '' }, t)))));
    })));
    q.scrollTop = top;
    renderTop();
  }

  const missing = (b) => O.FIELDS.filter(([k]) => !b.meta[k] && !O.OPTIONAL.has(k));
  const HINT = { authors: 'Separate several with &', authorSort: '', tags: 'Separate with commas', ids: 'For example goodreads:12345', rating: 'Out of 5', date: 'YYYY-MM-DD, YYYY-MM or YYYY', description: '' };

  function field(b, k, label, cls) {
    const id = 'f-' + k;
    const input = k === 'description' ? h('textarea', { id, rows: 8, value: b.meta[k] }) : h('input', { id, value: b.meta[k], placeholder: HINT[k] || null, autocomplete: 'off', inputmode: /^(index|pages|rating)$/.test(k) ? 'decimal' : null, spellcheck: /^(tags|subtitle|title)$/.test(k) ? 'true' : 'false', list: k === 'series' ? 'seriesList' : null });
    const note = h('div', { class: 'note', id: id + '-n' });
    const row = h('div', { class: 'field ' + (cls || '') }, h('label', { for: id }, label), input, note);
    input.setAttribute('aria-describedby', id + '-n');
    const draw = () => {
      const now = b.meta[k], was = b.orig[k], alt = b.alt[k];
      const changed = now !== was;
      row.classList.toggle('changed', changed);
      row.classList.toggle('gap', !now && !O.OPTIONAL.has(k));
      const parts = [];
      const short = (s) => (s.length > 90 ? s.slice(0, 88) + '…' : s);
      if (changed) {
        parts.push(b.from[k] === 'you' ? 'Edited by you.' : b.from[k] ? 'From ' + b.from[k] + '.' : '', was ? h('span', null, ' Was: ', h('s', null, short(was))) : '', ' ', btn('Undo', () => { const old = Object.assign({}, b.meta); b.meta[k] = was; delete b.from[k]; if (k === 'title' || k === 'authors') sorts(b, old); renderQueue(); renderDetail(); }, 'link'));
      }
      if (alt && alt.value !== now) parts.push(h('span', { class: 'alt' }, alt.source + ' says: ' + short(alt.value) + ' ', btn('Use it', () => { const old = Object.assign({}, b.meta); b.meta[k] = alt.value; b.from[k] = alt.source; sorts(b, old); renderQueue(); renderDetail(); }, 'link')));
      if (k === 'isbn' && now && !U.isbn13(now)) parts.push(h('span', { class: 'bad' }, 'This ISBN has a wrong digit, so it won’t be saved.'));
      note.replaceChildren(...parts.filter(Boolean));
    };
    input.addEventListener('input', () => { b.meta[k] = k === 'description' ? input.value : input.value.trimStart(); b.from[k] = 'you'; draw(); });
    input.addEventListener('change', () => {
      const old = Object.assign({}, b.meta, input.dataset.old ? { [k]: input.dataset.old } : {});
      let v = b.meta[k].trim();
      if (k === 'isbn') v = U.isbn13(v) || v; if (k === 'asin') v = U.asin(v) || v.toUpperCase(); if (k === 'date') v = U.date(v) || v; if (k === 'language') v = U.lang(v) || v; if (k === 'index') v = U.toNumber(v) || ''; if (k === 'rating') v = v && !isNaN(parseFloat(v)) ? String(Math.min(5, Math.max(0, parseFloat(v)))) : ''; if (k === 'pages') v = v.replace(/\D/g, '');
      b.meta[k] = v; input.value = v;
      if (k === 'title' || k === 'authors') { sorts(b, old); renderDetail(); }
      if (b.status === 'done') b.saved = false;
      input.dataset.old = v; draw(); renderQueue();
    });
    input.dataset.old = b.meta[k];
    draw();
    return row;
  }

  function renderDetail() {
    const el = main.querySelector('.detail');
    if (!el) return;
    const b = current, active = document.activeElement && el.contains(document.activeElement) ? document.activeElement.id : '';
    if (!b) return;
    const remove = btn('Remove from list', () => { const i = books.indexOf(b); books.splice(i, 1); current = books[Math.min(i, books.length - 1)] || null; if (!books.length) main.replaceChildren(); render(); }, 'link');
    if (b.status === 'waiting' || b.status === 'reading') { el.replaceChildren(h('h2', null, b.file.name), h('p', null, 'Checking the file.')); return; }
    if (b.status === 'dead') { el.replaceChildren(h('h2', null, b.file.name), h('div', { class: 'deadnote' }, h('p', null, b.dead)), b.issues.length ? issues(b) : '', h('p', null, remove)); return; }
    const L = Object.fromEntries(O.FIELDS);
    const f = (k, cls) => field(b, k, L[k], cls);
    const shown = b.newCover ? b.newCover.show : b.coverUrl;
    const img = shown ? h('img', { class: 'cover', src: shown, alt: 'Cover of ' + b.meta.title }) : h('div', { class: 'cover none' }, 'No cover');
    const size = h('p', { class: 'cover-size' });
    if (shown) img.addEventListener('load', () => { size.textContent = img.naturalWidth + ' × ' + img.naturalHeight + (b.newCover ? ', replaced' : ''); });
    const choices = b.covers.length ? h('div', { class: 'covers' }, b.covers.map((u) => {
      const i = h('img', { src: u, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      const c = h('button', { type: 'button', title: 'Use this cover', 'aria-label': 'Use this cover', 'aria-pressed': b.newCover && b.newCover.url === u ? 'true' : 'false', onclick: async () => { c.disabled = true; const cv = await S.cover(u); c.disabled = false; if (!cv) { toast('That site won’t let the picture be downloaded. Save it yourself and use “Add picture”.'); return; } useCover(b, cv); if (current === b) renderDetail(); } }, i);
      i.addEventListener('error', () => c.remove()); i.addEventListener('load', () => { if (i.naturalWidth < 80) c.remove(); else c.title = 'Use this cover, ' + i.naturalWidth + ' × ' + i.naturalHeight; });
      return c;
    })) : null;
    const m = missing(b);
    const kids = [
      h('div', { class: 'head' }, h('p', { class: 'fname' }, b.file.name), btn(b.status === 'searching' ? 'Finding details' : 'Find details', () => find(b), 'btn find' + (b.status === 'todo' || b.status === 'searching' ? ' main' : ''), { disabled: b.status === 'searching' })),
      h('div', { class: 'sheet' },
        h('div', { class: 'cover-col' }, img, size, choices, h('div', { class: 'cover-act' }, btn('Add picture', () => $('coverPicker').click(), 'link'), b.newCover && b.coverUrl ? btn('Keep original', () => { useCover(b, null); renderDetail(); }, 'link') : null)),
        h('div', { class: 'grid' }, f('title', 'w6'), f('subtitle', 'w6'), f('titleSort', 'w6'), f('authors', 'w3'), f('authorSort', 'w3'), f('series', 'w5'), f('index', 'w1'),
          f('publisher', 'w2'), f('date', 'w2'), f('language', 'w2'), f('tags', 'w6'), f('isbn', 'w2'), f('asin', 'w2'), f('pages', 'w1'), f('rating', 'w1'), f('ids', 'w6'), f('description', 'w6'),
          f('translators', 'w2'), f('illustrators', 'w2'), f('editors', 'w2'), f('rights', 'w6'))),
      h('datalist', { id: 'seriesList' }, [...new Set(books.map((x) => x.meta.series).filter(Boolean))].map((s) => h('option', { value: s }))),
      issues(b),
      b.excerpt ? h('details', { class: 'peek' }, h('summary', null, 'Read the opening pages'), h('p', null, b.excerpt)) : null,
      h('p', { class: 'aside' }, remove),
      h('div', { class: 'bar' },
        b.status === 'done' ? btn('Reopen', () => { b.status = b.chosen ? 'matched' : 'todo'; render(); }) : btn('Mark as fixed and go to next', () => finish(b), 'btn main', { title: 'Ctrl + Enter' }),
        btn('Download this book', async () => { if (!b.meta.title.trim()) { toast('Give the book a title first.'); return; } if (b.status !== 'done') b.status = 'done'; await download([b], false); }),
        h('span', { class: 'bar-note' }, m.length ? ['Still empty: ' + m.map(([, l]) => (l === 'ISBN' ? l : l.toLowerCase())).join(', ') + '. ', h('a', { href: amazonLink(b), target: '_blank', rel: 'noopener noreferrer' }, 'Look on Amazon')] : 'All main details are filled in.')),
    ];
    const top = el.dataset.id === String(b.id) ? el.scrollTop : 0;
    el.replaceChildren(...kids.filter(Boolean)); el.dataset.id = b.id; el.scrollTop = top;
    if (active && $(active)) $(active).focus();
  }

  function issues(b) {
    const fixed = b.issues.filter((i) => i.level === 'fixed'), warn = b.issues.filter((i) => i.level === 'warn');
    const li = (i) => h('li', { class: i.level }, i.text + '.', i.detail ? h('span', { class: 'more' }, ' ' + i.detail) : null);
    if (!b.issues.length) return h('section', { class: 'issues' }, h('h3', null, 'File check'), h('p', null, 'The file itself is sound. Only the details needed work.'));
    return h('section', { class: 'issues' }, h('h3', null, 'File check'),
      warn.length ? [h('h4', null, 'Needs your attention'), h('ul', null, warn.map(li))] : null,
      fixed.length ? [h('h4', null, fixed.length + (fixed.length === 1 ? ' problem repaired' : ' problems repaired')), h('ul', null, fixed.map(li))] : null);
  }

  const amazonLink = (b) => 'https://' + prefs.amazon + (b.meta.asin ? '/dp/' + b.meta.asin : '/s?i=digital-text&k=' + encodeURIComponent(U.squash(U.searchTitle(b.meta.title) + ' ' + (U.splitAuthors(b.meta.authors)[0] || ''))));

  function renderMatches() {
    const el = main.querySelector('.matches');
    if (!el) return;
    const b = current;
    if (!b || !['todo', 'matched', 'done', 'searching'].includes(b.status)) { el.replaceChildren(); return; }
    const q = b.query || queryFor(b);
    const box = (id, label, v) => h('div', { class: 'field' }, h('label', { for: id }, label), h('input', { id, value: v || '', autocomplete: 'off' }));
    const form = h('form', { class: 'search', onsubmit: (e) => { e.preventDefault(); search(b, false, { title: $('q-t').value.trim(), author: $('q-a').value.trim(), isbn: U.isbn13($('q-i').value) }); } },
      box('q-t', 'Title', q.title), box('q-a', 'Author', q.author), box('q-i', 'ISBN', q.isbn), h('button', { class: 'btn', disabled: b.status === 'searching' }, b.status === 'searching' ? 'Searching' : b.searched ? 'Search again' : 'Search'));
    const items = b.list.slice(0, 14).map((c) => {
      const using = b.chosen === c, cover = c.thumb || c.covers[0];
      const i = cover ? h('img', { src: cover.replace(/-L\.jpg$/, '-M.jpg'), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null;
      if (i) { i.addEventListener('error', () => i.remove()); i.addEventListener('load', () => { if (i.naturalWidth < 30) i.remove(); }); }
      const conf = c.clipped ? 'Sent by you' : c.score >= 0.88 ? 'Strong match' : c.score >= 0.65 ? 'Possible match' : 'Weak match';
      return h('li', { class: 'match' + (using ? ' using' : '') }, h('div', { class: 'thumb' }, i),
        h('div', { class: 'match-body' }, h('p', { class: 'match-title' }, c.title, c.subtitle ? h('span', null, ': ' + c.subtitle) : null),
          c.authors ? h('p', null, c.authors) : null, c.series ? h('p', null, c.series + (c.index ? ', number ' + c.index : '')) : null,
          h('p', { class: 'dim' }, [c.publisher, c.date, c.language && U.langName(c.language), c.isbn].filter(Boolean).join(', ')),
          h('p', { class: 'dim' }, h('span', { class: 'conf ' + (c.score >= 0.88 ? 'hi' : c.score >= 0.65 ? 'mid' : 'lo') }, conf), ', ', c.url ? h('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer' }, c.source) : c.source),
          btn(b.applying === c ? 'Filling in' : using ? 'Used' : 'Use this', () => apply(b, c), 'btn small', { disabled: !!b.applying || using })));
    });
    const st = Object.values(b.state);
    const skipped = S.all.filter((s) => s.needsKey && !prefs.googleKey);
    const mark = h('a', { class: 'mark', href: R.bookmarklet(), draggable: 'true', onclick: (e) => { e.preventDefault(); toast('Drag this button onto your bookmarks bar. It only works from there.'); } }, 'Send to Tomewright');
    el.replaceChildren(
      h('h2', null, 'Matches'), h('details', { class: 'tweak', open: b.tweak, ontoggle: (e) => { b.tweak = e.target.open; } }, h('summary', null, 'Search with a different title or author'), form),
      items.length ? h('ol', { class: 'match-list' }, items) : h('p', { class: 'none-yet' }, b.status === 'searching' ? 'Asking the book databases.' : b.searched ? 'Nothing matched. Try a shorter title above, or look on Amazon below.' : 'Not searched yet.'),
      st.length ? h('ul', { class: 'sources' }, st.map((s) => h('li', { class: s.error ? 'bad' : '' }, s.name + ': ' + (s.busy ? 'searching' : s.error ? s.error : s.count + (s.count === 1 ? ' result' : ' results')))), skipped.map((s) => h('li', null, s.name + ': ', btn('add a free key', settings, 'link')))) : null,
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: prefs.fillOnly, onchange: (e) => { prefs.fillOnly = e.target.checked; keepPrefs(); } }), 'Only fill empty details, never replace'),
      h('section', { class: 'amazon' }, h('h3', null, 'Amazon and Goodreads'),
        h('p', null, 'These sites hold the most detail on Kindle-only books, but block other websites from reading them. Your own browser can.'),
        h('ol', null, h('li', null, 'Once only: drag ', mark, ' to your bookmarks bar.'), h('li', null, h('a', { href: amazonLink(b), target: '_blank', rel: 'noopener noreferrer' }, b.meta.asin ? 'Open this book on Amazon' : 'Find it on Amazon'), ' or ', h('a', { href: 'https://www.goodreads.com/search?q=' + encodeURIComponent(b.meta.isbn || U.searchTitle(b.meta.title) + ' ' + (U.splitAuthors(b.meta.authors)[0] || '')), target: '_blank', rel: 'noopener noreferrer' }, 'Goodreads'), '.'), h('li', null, 'On the book’s page, press the bookmark, then “Send to Tomewright”.')))
    );
  }

  const POOL = [['final_FINAL(2).epub', 'dead'], ['9780000000000-ebook.epub', 'todo'], ['Unknown - Unknown.epub', 'todo']];
  const FIXED = [['The Salt Road', 'The Lantern Coast 3'], ['A Winter of Small Fires', 'Ines Okafor'], ['Harbour Lights', 'The Lantern Coast 1']];
  const STEPS = [['Add your ePubs', 'Choose files, or drop a whole folder. Each book is checked and repaired straight away.'],
    ['Check the matches', 'Each book is matched to public book databases. Changes are marked, and you can undo any of them.'],
    ['Download the fixed books', 'Save one book or the whole set. Calibre and Kavita can read the details.']];
  const FIXES = [['Damaged downloads', 'Files that were cut short, or have a missing or broken index.'], ['Broken pages', 'Unclosed tags, bad characters and the wrong text encoding.'], ['Missing contents', 'A broken or missing contents list, reading order or cover marker.'],
    ['Wrong or missing details', 'Title, author, series and number, publisher, date, tags, ISBN and more.'], ['Missing covers', 'Pick one from the matches, or add your own picture.'], ['Messy file names', 'Rename by title and author, or sort into series folders.']];
  function welcome() {
    const out = (url, text) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text);
    return h('div', null,
      h('div', { class: 'hero' }, h('div', { class: 'wrap welcome' },
        h('div', { class: 'pitch' }, h('h2', null, 'Repair ePubs and fill in what’s missing'),
          h('p', null, 'Fix damaged books, then find their title, author, series, cover and other details. Add one book or a few hundred.'),
          h('div', { class: 'pitch-act' }, btn('Choose ePubs', () => $('picker').click(), 'btn main big'), h('span', null, 'or drop files and folders anywhere on this page')),
          h('p', { class: 'fine' }, 'Free, with no account. Your books stay on this computer.')),
        h('div', { class: 'demo', 'aria-hidden': 'true' }, h('div', { class: 'pile' }, POOL.map(([t, s]) => h('div', { class: 'spine ' + s }, h('span', { class: 'spine-title' }, t)))), h('div', { class: 'pile' }, FIXED.map(([t, s]) => h('div', { class: 'spine done' }, h('span', { class: 'spine-title' }, t), h('span', { class: 'spine-sub' }, h('span', null, s)))))))),
      h('div', { class: 'wrap about' },
        h('section', null, h('h2', null, 'How it works'), h('ol', { class: 'steps' }, STEPS.map(([t, d]) => h('li', null, h('h3', null, t), h('p', null, d))))),
        h('section', null, h('h2', null, 'What it fixes'), h('dl', { class: 'endings' }, FIXES.map(([t, d]) => h('div', null, h('dt', null, t), h('dd', null, d))))),
        h('section', { class: 'info' }, h('h2', null, 'Your books stay private'), h('div', null,
          h('p', null, h('strong', null, 'Everything runs in your browser.'), ' Only the title, author, language, ISBN or ASIN is sent to look a book up, and your original files are never changed.'),
          h('p', null, 'Every book is looked up in ', out('https://openlibrary.org/', 'Open Library'), ', ', out('https://www.apple.com/apple-books/', 'Apple Books'), ', ', out('https://inventaire.io/', 'Inventaire'), ', ', out('https://www.wikidata.org/', 'Wikidata'), ' and ', out('https://www.wikipedia.org/', 'Wikipedia'), '. You can add Google Books with your own free key, or send details from an Amazon or Goodreads page.'),
          h('p', null, 'Library catalogues in Germany, Finland, France, Austria, Switzerland, Luxembourg, Spain, Sweden, Norway, Japan, Israel and Brazil are asked only about books in a matching language. ', out('https://mangabaka.org/', 'MangaBaka'), ' (which includes data from ', out('https://mangabaka.org/api', 'other providers'), ') and ', out('https://kitsu.app/', 'Kitsu'), ' are asked only about manga and light novels. You can turn any of them off in Settings.'),
          h('p', null, 'Tomewright can’t bring back text that is no longer in a file, and it doesn’t remove DRM. It tells you when either is the problem.')))));
  }

  /* ---------- settings ---------- */
  const GROUPS = { 'Every book': 'Search for every book', 'Manga and light novels': 'Only when a book looks like manga or a light novel', 'By language': 'Only for books in a matching language' };
  function settings() {
    const d = $('dialog');
    const row = (label, el, hint) => { const id = 's-' + label.replace(/\W/g, ''); el.id = id; return h('div', { class: 'field' }, h('label', { for: id }, label), el, hint ? h('div', { class: 'note' }, hint) : null); };
    const pick = (val, opts, on) => { const s = h('select', { onchange: (e) => { on(e.target.value); keepPrefs(); } }, opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l))); return s; };
    d.replaceChildren(h('form', { method: 'dialog' }, h('h2', null, 'Settings'),
      row('Appearance', pick(prefs.theme, [['dark', 'Dark'], ['light', 'Light']], (v) => { prefs.theme = v; })),
      row('File names', pick(prefs.naming, [['author', 'Title - Author'], ['series', 'Series folders, for Kavita: Series/Series - 01'], ['original', 'Keep the original names']], (v) => { prefs.naming = v; })),
      row('Amazon site', pick(prefs.amazon, ['com', 'co.uk', 'ca', 'com.au', 'de', 'fr', 'es', 'it', 'nl', 'co.jp', 'in', 'com.br', 'com.mx'].map((t) => ['www.amazon.' + t, 'amazon.' + t]), (v) => { prefs.amazon = v; })),
      row('Apple Books store', pick(prefs.country, [['us', 'United States'], ['gb', 'United Kingdom'], ['ca', 'Canada'], ['au', 'Australia'], ['nz', 'New Zealand'], ['ie', 'Ireland'], ['de', 'Germany'], ['fr', 'France'], ['es', 'Spain'], ['it', 'Italy'], ['nl', 'Netherlands'], ['jp', 'Japan'], ['br', 'Brazil'], ['mx', 'Mexico']], (v) => { prefs.country = v; })),
      row('Google Books key (optional)', h('input', { value: prefs.googleKey, autocomplete: 'off', spellcheck: 'false', onchange: (e) => { prefs.googleKey = e.target.value.trim(); keepPrefs(); } }), h('span', null, 'Google no longer answers without one. It is free: turn on the Books API in ', h('a', { href: 'https://console.cloud.google.com/apis/library/books.googleapis.com', target: '_blank', rel: 'noopener noreferrer' }, 'Google Cloud'), ', then create an API key limited to that API. It is stored only in this browser.')),
      Object.keys(GROUPS).map((g) => h('fieldset', null, h('legend', null, GROUPS[g]), S.all.filter((s) => s.group === g).map((s) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !prefs.off[s.id], onchange: (e) => { if (e.target.checked) delete prefs.off[s.id]; else prefs.off[s.id] = 1; keepPrefs(); } }), s.name)))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: prefs.auto, onchange: (e) => { prefs.auto = e.target.checked; keepPrefs(); } }), 'Search for every book as soon as it is added'),
      h('div', { class: 'dialog-foot' }, h('button', { class: 'btn main' }, 'Close'), donate())));
    d.onclose = () => { if (books.length) render(); match(); };
    d.showModal();
  }

  /* ---------- details sent from Amazon or Goodreads ---------- */
  const chan = 'BroadcastChannel' in window ? new BroadcastChannel('tomewright') : null;
  function takeClip(raw) {
    const c = R.readClip(raw);
    if (!c) { toast('That page did not contain readable book details.'); return; }
    const rate = (b) => S.score(Object.assign({}, c), { title: U.searchTitle(b.meta.title), fullTitle: b.meta.title, author: U.splitAuthors(b.meta.authors)[0] || '', allAuthors: b.meta.authors, index: b.meta.index }) + (c.asin && c.asin === b.meta.asin ? 1 : 0);
    let b = current && open(current) ? current : null;
    if (!b || rate(b) < 0.6) { const o = books.filter(open).map((x) => [rate(x), x]).sort((x, y) => y[0] - x[0])[0]; if (o && o[0] >= 0.75) b = o[1]; }
    if (!b) { pendingClip = raw; toast('Received “' + c.title + '”. Add the book it belongs to.'); return; }
    b.list.unshift(c); b.searched = true;
    if (current !== b) current = b;
    render();
    if (rate(b) >= 0.6 || b.weakTitle) apply(b, c); else toast('“' + c.title + '” does not look like this book. Press “Use this” if it is.');
  }
  if (chan) chan.onmessage = (e) => { const d = e.data || {}; if (d.clip && !relay) { chan.postMessage({ ack: d.id }); takeClip(d.clip); } };
  let relay = false;
  const hash = location.hash.match(/^#clip=(.+)$/);
  if (hash) {
    const raw = U.unpct(hash[1]), id = U.uuid();
    history.replaceState(null, '', location.pathname + location.search);
    if (chan) {
      relay = true;
      const c = new BroadcastChannel('tomewright');
      const t = setTimeout(() => { relay = false; c.close(); pendingClip = raw; const k = R.readClip(raw); toast(k ? 'Received “' + k.title + '”. Now add the ePub it belongs to.' : 'Nothing readable arrived.'); }, 900);
      c.onmessage = (e) => { if (e.data && e.data.ack === id) { clearTimeout(t); main.replaceChildren(h('div', { class: 'hero' }, h('div', { class: 'wrap welcome' }, h('div', { class: 'pitch' }, h('h2', null, 'Sent'), h('p', null, 'The details are in your other Tomewright tab. You can close this one.'))))); window.close(); } };
      c.postMessage({ clip: raw, id });
    } else pendingClip = raw;
  }

  /* ---------- wiring ---------- */
  addEventListener('resize', () => document.documentElement.style.setProperty('--top', document.querySelector('.top').offsetHeight + 'px'));
  $('picker').addEventListener('change', (e) => { add(e.target.files); e.target.value = ''; });
  $('coverPicker').addEventListener('change', async (e) => { const f = e.target.files[0], b = current; e.target.value = ''; if (!f || !b) return; const data = new Uint8Array(await f.arrayBuffer()); if (!P.sniff(data)) { toast('That picture type isn’t supported. Use JPG, PNG, WebP or GIF.'); return; } useCover(b, { data, w: 0, h: 0, url: '' }); b.saved = false; renderDetail(); });
  async function dropped(dt) {
    const out = [], roots = [...dt.items].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (!roots.length) return [...dt.files];
    const walk = async (e) => { if (e.isFile) out.push(await new Promise((r, j) => e.file(r, j))); else { const rd = e.createReader(); let part; do { part = await new Promise((r, j) => rd.readEntries(r, j)); for (const x of part) await walk(x); } while (part.length); } };
    for (const r of roots) await walk(r).catch(() => null);
    return out.filter((f) => /\.(epub|zip)$/i.test(f.name));
  }
  addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); document.body.classList.add('dropping'); } });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
  addEventListener('drop', async (e) => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); document.body.classList.remove('dropping'); add(await dropped(e.dataTransfer)); });
  addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && current && open(current) && !$('dialog').open) { e.preventDefault(); if (document.activeElement) document.activeElement.blur(); finish(current); } });
  addEventListener('beforeunload', (e) => { if (books.some((b) => b.status === 'done' && !b.saved)) e.preventDefault(); });
  R.app = { books, buildOne, add };
  setInterval(() => { if (pendingClip && current && open(current)) { const r = pendingClip; pendingClip = null; takeClip(r); } }, 500);
  $('copyright').textContent = '\u00a9 Tomewright ' + new Date().getFullYear();
  render();
})();
