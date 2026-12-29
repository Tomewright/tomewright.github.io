/* Book databases that a web page may query directly, plus matching. */
(function () {
  'use strict';
  const R = window.Tomewright, U = R.util;
  const S = (R.sources = {});
  S.settings = { googleKey: '', country: 'us', off: {} };

  const last = {};
  async function pace(id, gap) { const now = Date.now(), at = Math.max(now, (last[id] || 0) + gap); last[id] = at; if (at > now) await U.sleep(at - now); }
  async function get(url, as) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (r.status === 404) return null;
      if (r.status === 429) throw new Error('busy, too many requests. Try again in a minute');
      if (!r.ok) throw new Error('replied with error ' + r.status);
      return as === 'text' ? r.text() : r.json();
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('did not answer in time');
      if (e instanceof TypeError) throw new Error('could not be reached');
      throw e;
    } finally { clearTimeout(t); }
  }
  S.pace = pace; S.get = get;
  const s1 = (v) => U.squash(Array.isArray(v) ? v[0] : v);
  const q = encodeURIComponent;

  const JUNKTAG = /^(series:|nyt:|award:|collectionid|reading level|lexile|general$|fiction, general$|accessible book|protected daisy|in library|large type|open library|overdrive|books?$|ebooks?$|romans?$|[a-z] [A-Z]|new york times|internet archive|\d+ )|staff pick|bestseller|=|\d{4}-\d\d-\d\d/i;
  S.tags = function (list) {
    const out = new Map();
    for (const raw of list) for (let t of String(raw).split(/\s*(?:\/|,|;| -- |--)\s*/)) {
      t = U.squash(t).replace(/^\d+(\.\d+)?\s+/, '');
      if (t.length < 3 || t.length > 40 || JUNKTAG.test(t)) continue;
      const k = t.toLowerCase();
      if (!out.has(k)) out.set(k, t === k ? t[0].toUpperCase() + t.slice(1) : t);
    }
    return [...out.values()];
  };

  function cand(source, o) {
    const c = Object.assign({ source, title: '', subtitle: '', authors: '', series: '', index: '', publisher: '', date: '', language: '', isbn: '', asin: '', ids: '', tags: [], rating: '', pages: '', shelf: null, translators: '', illustrators: '', editors: '', rights: '', description: '', covers: [], url: '' }, o);
    if (!c.subtitle && c.title.includes(': ') && !U.parseSeries(c.title.split(': ')[0])) { const i = c.title.indexOf(': '); if (i > 3 && !U.parseSeries(c.title)) { c.subtitle = c.title.slice(i + 2); c.title = c.title.slice(0, i); } }
    if (!c.series) {
      const p = U.parseSeries(c.title) || (c.subtitle && U.parseSeries(c.title + ': ' + c.subtitle));
      if (p && p.series) { c.series = p.series; c.index = p.index; c.guessedSeries = !p.sure; if (p.sure && p.title && /[(\[]/.test(c.title)) c.title = p.title; }
    }
    if (c.isbn) { const t = U.isbn10(c.isbn); if (t) c.covers.push(S.amazonCover(t)); }
    if (c.asin) c.covers.push(S.amazonCover(c.asin));
    return c;
  }
  S.amazonCover = (code) => 'https://m.media-amazon.com/images/P/' + code + '.01._SCLZZZZZZZ_.jpg';
  S.make = cand;

  /* ---------- Open Library ---------- */
  const OL = 'https://openlibrary.org';
  const openlibrary = {
    id: 'openlibrary', name: 'Open Library', gap: 400,
    async find(qy) {
      const f = '&limit=12&fields=key,title,subtitle,author_name,first_publish_year,isbn,publisher,language,subject,cover_i,series_name,series_position,ratings_average,number_of_pages_median,editions,editions.key,editions.title,editions.subtitle,editions.isbn,editions.publisher,editions.publish_date,editions.language,editions.cover_i';
      const ask = async (p) => { await pace('openlibrary', this.gap); return ((await get(OL + '/search.json?' + p + f)) || {}).docs || []; };
      let docs = [];
      if (qy.isbn) docs = await ask('q=isbn:' + qy.isbn);
      if (!docs.length && qy.title) {
        docs = await ask('title=' + q(qy.title) + (qy.author ? '&author=' + q(qy.author) : ''));
        if (!docs.length) docs = await ask('q=' + q(U.squash(qy.title + ' ' + (qy.author || ''))));
        if (!docs.length && qy.author) docs = await ask('title=' + q(qy.title));
      }
      return docs.map((d) => {
        const e = (d.editions && d.editions.docs && d.editions.docs[0]) || {};
        const isbns = (e.isbn || []).map(U.isbn13).filter(Boolean);
        const lang = e.language || d.language || [];
        return cand('Open Library', {
          title: s1(e.title || d.title), subtitle: s1(e.subtitle || d.subtitle), authors: (d.author_name || []).slice(0, 5).join(' & '),
          series: s1(d.series_name), index: U.toNumber(s1(d.series_position)), publisher: s1(e.publisher || d.publisher),
          date: U.date(s1(e.publish_date)) || String(d.first_publish_year || ''), language: U.lang(lang.includes('eng') && !e.language ? 'eng' : s1(lang)),
          isbn: qy.isbn && (d.isbn || []).includes(qy.isbn) ? qy.isbn : isbns[0] || '', tags: S.tags(d.subject || []).slice(0, 10),
          rating: d.ratings_average ? String(Math.round(d.ratings_average * 10) / 10) : '', pages: String(d.number_of_pages_median || ''),
          covers: [e.cover_i, d.cover_i].filter((x) => x > 0).map((x) => 'https://covers.openlibrary.org/b/id/' + x + '-L.jpg'),
          ids: e.key ? 'openlibrary:' + e.key.split('/').pop() : '', url: OL + (e.key || d.key), work: d.key, edition: e.key,
          more: async function () {
            await pace('openlibrary', 400);
            const [w, ed] = await Promise.all([this.work && get(OL + this.work + '.json').catch(() => null), this.edition && get(OL + this.edition + '.json').catch(() => null)]);
            const t = (x) => (x && x.description ? (typeof x.description === 'string' ? x.description : x.description.value || '') : '');
            const desc = (t(ed) || t(w)).replace(/\(\[?source.*$/is, '').replace(/-{5,}[\s\S]*$/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
            this.description = this.description || desc;
            if (!ed) return;
            this.pages = String(ed.number_of_pages || this.pages);
            this.subtitle = this.subtitle || s1(ed.subtitle);
            this.date = U.date(ed.publish_date) || this.date;
            if (!this.series || this.guessedSeries) { const p = U.parseSeries(s1(ed.series)); if (p && p.series) { this.series = p.series; this.index = p.index || this.index; this.guessedSeries = false; } else if (s1(ed.series)) { this.series = s1(ed.series); this.guessedSeries = false; } }
            const ids = Object.entries(ed.identifiers || {}).filter(([k]) => /^(goodreads|google|librarything|storygraph)$/.test(k)).map(([k, v]) => k + ':' + v[0]);
            if (ed.oclc_numbers) ids.push('oclc:' + ed.oclc_numbers[0]);
            if (ed.lccn) ids.push('lccn:' + ed.lccn[0]);
            this.ids = [this.ids, ...ids].filter(Boolean).join(', ');
            this.asin = this.asin || U.asin(s1((ed.identifiers || {}).amazon));
            for (const c of ed.contributors || []) { const k = /transl/i.test(c.role) ? 'translators' : /illus/i.test(c.role) ? 'illustrators' : /edit/i.test(c.role) ? 'editors' : ''; if (k) this[k] = [this[k], c.name].filter(Boolean).join(' & '); }
          },
        });
      });
    },
  };

  /* ---------- Apple Books ----------
     Apple sends no permission header, only the older script-callback format, so
     the request runs in a sealed frame (apple.html) that cannot see this page. */
  let frame = null, seq = 0;
  const waiting = new Map();
  window.addEventListener('message', (e) => { if (!frame || e.source !== frame.contentWindow || !e.data) return; if (e.data.ready) { frame.isReady = true; frame.onReady && frame.onReady(); return; } const w = waiting.get(e.data.id); if (w) { waiting.delete(e.data.id); w(e.data); } });
  async function askApple(path) {
    if (!frame) {
      frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts'); frame.hidden = true; frame.src = 'apple.html'; frame.title = 'Apple Books lookup';
      const up = new Promise((r) => { frame.onReady = r; });
      document.body.append(frame);
      await Promise.race([up, U.sleep(4000)]);
    } else if (!frame.isReady) await U.sleep(800);
    const id = ++seq;
    const res = await new Promise((ok) => { waiting.set(id, ok); frame.contentWindow.postMessage({ id, path }, '*'); setTimeout(() => { if (waiting.delete(id)) ok({ error: 'did not answer in time' }); }, 15000); });
    if (res.error) throw new Error(res.error);
    return (res.data && Array.isArray(res.data.results) ? res.data.results : []).filter((x) => x && x.trackName);
  }
  const apple = {
    id: 'apple', name: 'Apple Books',
    async find(qy) {
      const cc = /^[a-z]{2}$/i.test(S.settings.country) ? S.settings.country : 'us';
      let r = [];
      if (qy.isbn) { await pace('apple', 3100); r = await askApple('lookup?isbn=' + qy.isbn + '&country=' + cc); }
      if (!r.length && qy.title) { await pace('apple', 3100); r = await askApple('search?entity=ebook&media=ebook&limit=12&country=' + cc + '&term=' + q(U.squash(qy.title + ' ' + (qy.author || '')))); }
      return r.map((d) => cand('Apple Books', {
        title: s1(d.trackCensoredName || d.trackName), authors: U.squash(d.artistName).replace(/,\s+(?=[^,]*\s)/g, ' & '), date: U.date(String(d.releaseDate || '').slice(0, 10)),
        description: U.htmlToText(d.description), tags: S.tags((d.genres || []).filter((g) => g !== 'Books')).slice(0, 8), rating: d.averageUserRating ? String(Math.round(d.averageUserRating * 10) / 10) : '',
        isbn: qy.isbn && r.length === 1 ? qy.isbn : '', ids: d.trackId ? 'apple:' + d.trackId : '', url: /^https:/.test(d.trackViewUrl) ? d.trackViewUrl : '',
        covers: d.artworkUrl100 ? [String(d.artworkUrl100).replace(/^http:/, 'https:').replace(/\/\d+x\d+bb\./, '/1400x2100bb.')] : [], thumb: d.artworkUrl100 ? String(d.artworkUrl100).replace(/^http:/, 'https:') : '',
      }));
    },
  };

  /* ---------- Google Books (needs the user's own free key) ---------- */
  const google = {
    id: 'google', name: 'Google Books', needsKey: true,
    async find(qy) {
      const key = '&key=' + q(S.settings.googleKey);
      const ask = async (x) => { await pace('google', 150); return ((await get('https://www.googleapis.com/books/v1/volumes?maxResults=12&printType=books&q=' + x + key)) || {}).items || []; };
      let r = qy.isbn ? await ask('isbn:' + qy.isbn) : [];
      if (!r.length && qy.title) r = await ask('intitle:' + q('"' + qy.title + '"') + (qy.author ? '+inauthor:' + q('"' + qy.author + '"') : ''));
      if (!r.length && qy.title) r = await ask(q(qy.title + ' ' + (qy.author || '')));
      const make = (d) => { const v = d.volumeInfo || {}; const isbn = (v.industryIdentifiers || []).map((i) => U.isbn13(i.identifier)).find(Boolean) || ''; return { title: s1(v.title), subtitle: s1(v.subtitle), authors: (v.authors || []).join(' & '), publisher: s1(v.publisher), date: U.date(v.publishedDate), language: U.lang(v.language), description: U.htmlToText(v.description), tags: S.tags(v.categories || []).slice(0, 10), rating: v.averageRating ? String(v.averageRating) : '', pages: v.pageCount ? String(v.pageCount) : '', isbn, ids: 'google:' + d.id, url: 'https://books.google.com/books?id=' + q(d.id), thumb: v.imageLinks ? String(v.imageLinks.thumbnail || '').replace(/^http:/, 'https:') : '' }; };
      return r.map((d) => cand('Google Books', Object.assign(make(d), { more: async function () { await pace('google', 150); const f = await get('https://www.googleapis.com/books/v1/volumes/' + q(d.id) + '?' + key.slice(1)).catch(() => null); if (!f) return; const n = make(f); for (const k of ['publisher', 'description', 'pages', 'subtitle']) this[k] = n[k] || this[k]; if (n.tags.length) this.tags = n.tags; } })));
    },
  };

  /* ---------- German National Library ---------- */
  const dnb = {
    id: 'dnb', name: 'German National Library',
    async find(qy) {
      const words = (s) => U.norm(s).split(' ').filter(Boolean).slice(0, 8).join(' ');
      const ask = async (c) => { await pace('dnb', 300); return new DOMParser().parseFromString((await get('https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&recordSchema=oai_dc&maximumRecords=10&query=' + q(c), 'text')) || '<x/>', 'text/xml'); };
      let doc = qy.isbn ? await ask('num=' + qy.isbn) : null;
      const recs = (d) => (d ? [...d.getElementsByTagNameNS('http://www.openarchives.org/OAI/2.0/oai_dc/', 'dc')] : []);
      if (!recs(doc).length && qy.title) { const name = words(qy.author || '').split(' ').pop(); doc = await ask('tit="' + words(qy.title) + '"' + (name ? ' and per="' + name + '"' : '')); }
      return recs(doc).map((r) => {
        const all = (n) => [...r.children].filter((e) => e.localName === n).map((e) => U.squash(e.textContent));
        if (all('format').concat(all('type')).some((f) => /CD|Audio|Min\.|DVD|Blu-ray/i.test(f)) || all('creator').some((c) => /Erzähler|Sprecher/.test(c))) return null;
        const who = (re) => all('creator').concat(all('contributor')).filter((c) => re.test(c)).map((c) => c.replace(/\s*\[.*$/, '').replace(/^([^,]+),\s*(.+)$/, '$2 $1')).join(' & ');
        const t = (all('title')[0] || '').replace(/^\[[^\]]*\]\s*;\s*/, '').split(' / ')[0].split(' : ');
        const isbn = all('identifier').map((i) => U.isbn13(i.split(' ')[0])).find(Boolean) || '';
        const idn = all('identifier').find((x) => /^\d{8,10}[\dX]?$/.test(x) && !U.isbn13(x));
        return cand('German National Library', { title: t[0], subtitle: t.slice(1).join(': '), authors: who(/Verfasser|Autor/) || who(/^[^[]+$/), translators: who(/Übersetz/), illustrators: who(/Illustrat/), editors: who(/Herausgeb/), publisher: (all('publisher')[0] || '').split(' : ').pop(), date: U.date(all('date')[0]), language: U.lang(all('language')[0]), isbn, pages: ((all('format')[0] || '').match(/(\d+)\s*(?:Seiten|S\.)/) || [])[1] || '', tags: S.tags(all('subject').filter((x) => !/^[A-Z] /.test(x))).slice(0, 6), ids: idn ? 'dnb:' + idn : '', url: idn ? 'https://d-nb.info/' + idn : '' });
      }).filter(Boolean);
    },
  };

  S.all = [openlibrary, apple, google, dnb];
  for (const s of S.all) s.group = 'Every book';
  S.usable = (qy) => S.all.filter((s) => !S.settings.off[s.id] && !(s.needsKey && !S.settings.googleKey) && !(qy && s.when && !s.when(qy)));

  /* ---------- matching ---------- */
  const dice = (a, b) => { const x = U.norm(a).split(' ').filter(Boolean), y = U.norm(b).split(' ').filter(Boolean); if (!x.length || !y.length) return 0; const pool = y.slice(); let hit = 0; x.forEach((w) => { const i = pool.indexOf(w); if (i >= 0) { hit++; pool.splice(i, 1); } }); return (2 * hit) / (x.length + y.length); };
  S.alike = (a, b) => dice(U.searchTitle(a), U.searchTitle(b));
  const numberOf = (t) => { const p = U.parseSeries(t); return p ? p.index : ''; };
  S.score = function (c, qy) {
    const want = qy.fullTitle || qy.title || '';
    const bases = (t) => [t, U.searchTitle(t), t.split(/:\s/)[0]];
    let ts = 0;
    for (const a of bases(want)) for (const b of bases(c.title)) ts = Math.max(ts, dice(a, b));
    // A sub-title-only entry such as "Unsouled" against series "Cradle"
    const wn = qy.index || numberOf(want), cn = c.index || numberOf(c.title);
    if (wn && cn && wn !== cn) ts *= 0.45;
    else if (wn && !cn && wn !== '1' && dice(U.searchTitle(want), c.title) < 1) ts *= 0.75;
    else if (!wn && cn && cn !== '1' && numberOf(c.title)) ts *= 0.7;
    if (/\b(summary|study guide|analysis|box(ed)? set|collection set|books? \d+\s*[-–]\s*\d+|workbook|sampler)\b/i.test(c.title + ' ' + c.subtitle) && !/\b(summary|guide|box|books? \d+\s*[-–])/i.test(want)) ts *= 0.6;
    let as = null;
    if (qy.author && c.authors) { const cl = U.norm(c.authors).split(' '); as = 0; for (const n of U.splitAuthors(qy.allAuthors || qy.author)) { const w = U.norm(n).split(' '); as = Math.max(as, cl.includes(w[w.length - 1]) ? (w.some((x) => x.length > 1 && x !== w[w.length - 1] && cl.includes(x)) || w.length === 1 ? 1 : 0.8) : 0); } }
    // Japanese and Chinese names are written with or without a space.
    if (as === 0 && /[\u3040-\u9fff]/.test(qy.author)) { const tight = (x) => U.norm(x).replace(/ /g, ''); if (tight(c.authors).includes(tight(qy.author))) as = 1; }
    let s = as === null ? ts * 0.84 : ts * 0.65 + as * 0.35;
    if (as === 0) s = Math.min(s, 0.6);
    if (qy.isbn && c.isbn === qy.isbn) s = want && ts < 0.34 ? Math.max(s, 0.62) : Math.max(s, 0.97);
    if (qy.language && c.language && c.language.slice(0, 2) !== qy.language.slice(0, 2)) s -= 0.2;
    return Math.max(0, Math.min(1, s));
  };

  /* Ask every source at once; report() is called as answers arrive. */
  const fails = {}; // a source that fails three times running is left alone for five minutes
  S.search = async function (qy, report) {
    const list = [], state = {};
    await Promise.all(S.usable(qy).map(async (src) => {
      const f = fails[src.id] || (fails[src.id] = { n: 0, until: 0 });
      if (src.penalty && f.until > Date.now()) { state[src.id] = { name: src.name, error: 'not answering, so skipped for a few minutes' }; return; }
      state[src.id] = { name: src.name, busy: true }; report && report(list, state);
      try {
        const r = await src.find(qy);
        f.n = 0;
        // The sources added later break ties in favour of the original ones.
        r.forEach((c) => { c.score = Math.max(0, S.score(c, qy) - (src.penalty || 0)); c.gapsOnly = !!src.penalty; if (c.score >= 0.35) list.push(c); });
        state[src.id] = { name: src.name, count: r.length };
      } catch (e) { if (++f.n >= 3) { f.n = 0; f.until = Date.now() + 300000; } state[src.id] = { name: src.name, error: e.message }; }
      list.sort((a, b) => b.score - a.score);
      report && report(list, state);
    }));
    return { list, state };
  };

  /* One match, topped up from every other source that agrees it is the same book. */
  S.combine = async function (base, list) {
    const same = (c) => c !== base && c.score >= 0.85 && (!base.index || !c.index || base.index === c.index) && (!base.language || !c.language || base.language.slice(0, 2) === c.language.slice(0, 2)) && Math.max(dice(U.searchTitle(c.title), U.searchTitle(base.title)), dice(c.title, base.title)) > 0.7;
    const one = new Set([base.source]);
    const peers = list.filter((c) => { if (!same(c)) return false; if (one.has(c.source)) return false; one.add(c.source); return true; });
    const all = [base, ...peers];
    await Promise.all(all.map((c) => { if (!c.more) return null; const f = c.more; c.more = null; return f.call(c).catch(() => null); }));
    const out = { from: {}, covers: [], values: {}, weak: {} }; // weak: fill a gap, but never replace what the book says
    const take = (k, order) => { const c = (order || all).find((x) => x[k] && x[k].length); if (c) { out.values[k] = c[k]; out.from[k] = c.source; } };
    ['title', 'subtitle', 'authors', 'publisher', 'date', 'language', 'isbn', 'asin', 'rating', 'pages', 'translators', 'illustrators', 'editors', 'rights'].forEach((k) => take(k));
    // Best first: a stated series with its number, a stated series, then one read from a title.
    const inOrder = [...all.filter((c) => c.series && !c.guessedSeries && c.index), ...all.filter((c) => c.series && !c.guessedSeries && !c.index), ...all.filter((c) => c.series && c.guessedSeries)];
    take('series', inOrder); const sc = inOrder[0]; if (sc && sc.index) { out.values.index = sc.index; out.from.index = sc.source; }
    if (sc && sc.guessedSeries) out.from.series = out.from.index = 'the title';
    const sh = !sc && all.find((c) => c.shelf); if (sh) { out.values.series = sh.shelf.series; out.values.index = sh.shelf.index; out.from.series = out.from.index = sh.source; out.weak.series = out.weak.index = true; }
    if (sc && sc.gapsOnly) out.weak.series = out.weak.index = true;
    take('description', all.slice().sort((a, b) => !!a.lastResort - !!b.lastResort || Math.min(b.description.length, 1500) - Math.min(a.description.length, 1500)));
    if (all.some((c) => c.lastResort && c.source === out.from.description)) out.weak.description = true;
    const tags = S.tags(all.flatMap((c) => c.tags)).slice(0, 12); if (tags.length) { out.values.tags = tags.join(', '); out.from.tags = all.filter((c) => c.tags.length).map((c) => c.source).join(' + '); }
    const ids = [...new Set(all.flatMap((c) => c.ids.split(/\s*,\s*/)).filter(Boolean))]; if (ids.length) { out.values.ids = ids.join(', '); out.from.ids = 'all matches'; }
    out.covers = [...new Set(all.flatMap((c) => c.covers))];
    return out;
  };

  /* Download a cover, rejecting the 1-pixel blanks some sites send. */
  S.cover = async function (url) {
    if (!/^https:\/\//.test(url)) return null;
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(url, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok) return null;
      const data = new Uint8Array(await r.arrayBuffer());
      if (data.length < 1500 || !R.repair.sniff(data)) return null;
      const b = await createImageBitmap(new Blob([data]));
      return b.width < 80 ? null : { data, w: b.width, h: b.height, url };
    } catch (e) { return null; } finally { clearTimeout(t); }
  };
})();
