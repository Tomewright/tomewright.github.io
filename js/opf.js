/* Reading and writing book details in the package (OPF) file. */
(function () {
  'use strict';
  const R = window.Tomewright, U = R.util;
  const O = (R.opf = {});
  const OPF = (O.OPF = 'http://www.idpf.org/2007/opf'), DC = (O.DC = 'http://purl.org/dc/elements/1.1/');

  /* Every detail the app handles. All values are plain strings. */
  O.FIELDS = [
    ['title', 'Title'], ['subtitle', 'Subtitle'], ['titleSort', 'Title sort'], ['authors', 'Authors'], ['authorSort', 'Author sort'],
    ['series', 'Series'], ['index', 'Number'], ['publisher', 'Publisher'], ['date', 'Published'], ['language', 'Language'],
    ['tags', 'Tags'], ['isbn', 'ISBN'], ['asin', 'ASIN'], ['ids', 'Other IDs'], ['rating', 'Rating'], ['pages', 'Pages'],
    ['translators', 'Translators'], ['illustrators', 'Illustrators'], ['editors', 'Editors'], ['rights', 'Rights'], ['description', 'Description'],
  ];
  /* Details most books genuinely do not have, so an empty one is not a gap. */
  O.OPTIONAL = new Set(['subtitle', 'translators', 'illustrators', 'editors', 'ids', 'rights', 'asin', 'series', 'index']);
  O.blank = () => Object.fromEntries(O.FIELDS.map(([k]) => [k, '']));
  const ROLES = { trl: 'translators', ill: 'illustrators', edt: 'editors' };

  O.kids = (el) => (el ? [...el.children] : []);
  O.child = (el, name) => O.kids(el).find((c) => c.localName === name) || null;
  O.md = (doc) => O.child(doc.documentElement, 'metadata');
  O.isV3 = (doc) => /^3/.test(doc.documentElement.getAttribute('version') || '');
  const txt = (el) => U.squash(el && el.textContent);
  const dc = (doc, name) => O.kids(O.md(doc)).filter((e) => e.localName === name && e.namespaceURI === DC);
  const metas = (doc) => O.kids(O.md(doc)).filter((e) => e.localName === 'meta');
  const named = (doc, name) => metas(doc).filter((m) => (m.getAttribute('name') || '').toLowerCase() === name);
  const refs = (doc, el) => { const id = el.getAttribute('id'); return id ? metas(doc).filter((m) => m.getAttribute('refines') === '#' + id) : []; };
  const refine = (doc, el, prop) => txt(refs(doc, el).find((m) => m.getAttribute('property') === prop));
  O.attr = (el, name) => el.getAttributeNS(OPF, name) || el.getAttribute('opf:' + name) || '';
  O.drop = function (doc, el) { refs(doc, el).forEach((m) => O.drop(doc, m)); el.remove(); };

  O.newId = function (doc, stem) {
    const used = new Set([...doc.querySelectorAll('[id]')].map((e) => e.getAttribute('id')));
    let id = stem, n = 2;
    while (used.has(id)) id = stem + '-' + n++;
    return id;
  };
  O.addDc = function (doc, name, value, id) {
    const e = doc.createElementNS(DC, 'dc:' + name);
    if (id) e.setAttribute('id', O.newId(doc, id));
    e.textContent = value;
    O.md(doc).append(e);
    return e;
  };
  O.addMeta = function (doc, attrs, value) {
    const e = doc.createElementNS(OPF, 'meta');
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (value !== undefined) e.textContent = value;
    O.md(doc).append(e);
    return e;
  };

  /* An identifier as {kind, value}. */
  O.ident = function (el) {
    const raw = txt(el);
    let scheme = O.attr(el, 'scheme').toLowerCase(), value = raw;
    const m = raw.match(/^(?:urn:)?([a-z][a-z0-9_-]*):(.+)$/i);
    if (m && !/^https?$/i.test(m[1])) { if (!scheme || scheme === m[1].toLowerCase()) scheme = m[1].toLowerCase(); value = m[2]; }
    if (U.isbn13(value) && (scheme === 'isbn' || !scheme)) return { kind: 'isbn', value: U.isbn13(value) };
    if ((/asin|amazon/.test(scheme) || !scheme) && U.asin(value) && value.trim().length === 10) return { kind: 'asin', value: U.asin(value) };
    if (/^(goodreads|google|openlibrary|oclc|lccn|dnb|apple|hardcover|storygraph|librarything|doi|barnesnoble|kobo|wikidata|mangabaka|anilist|mal|kitsu)$/.test(scheme)) return { kind: scheme, value };
    return { kind: 'other', value: raw };
  };

  O.read = function (doc) {
    const m = O.blank();
    if (!O.md(doc)) return m;
    const titles = dc(doc, 'title').filter((t) => txt(t));
    const type = (t) => refine(doc, t, 'title-type');
    const main = titles.find((t) => type(t) === 'main') || titles.find((t) => !type(t)) || titles[0];
    m.title = txt(main);
    m.subtitle = txt(titles.find((t) => type(t) === 'subtitle')) || (named(doc, 'subtitle')[0] || { getAttribute: () => '' }).getAttribute('content') || '';
    m.titleSort = (main && (refine(doc, main, 'file-as') || O.attr(main, 'file-as'))) || (named(doc, 'calibre:title_sort')[0] ? named(doc, 'calibre:title_sort')[0].getAttribute('content') || '' : '');

    const people = { authors: [], sort: [], translators: [], illustrators: [], editors: [] };
    for (const el of [...dc(doc, 'creator'), ...dc(doc, 'contributor')]) {
      const name = txt(el);
      if (!name) continue;
      const role = (O.attr(el, 'role') || refine(doc, el, 'role')).toLowerCase();
      if (el.localName === 'creator' && (!role || role === 'aut')) { people.authors.push(name); people.sort.push(O.attr(el, 'file-as') || refine(doc, el, 'file-as')); }
      else if (ROLES[role]) people[ROLES[role]].push(name);
    }
    m.authors = people.authors.join(' & ');
    m.authorSort = people.sort.filter(Boolean).join(' & ');
    for (const k of Object.values(ROLES)) m[k] = [...new Set(people[k])].join(' & ');

    const cs = named(doc, 'calibre:series')[0], ci = named(doc, 'calibre:series_index')[0];
    if (cs) { m.series = U.squash(cs.getAttribute('content')); m.index = ci ? U.toNumber(ci.getAttribute('content')) : ''; }
    if (!m.series) {
      const c = metas(doc).filter((x) => x.getAttribute('property') === 'belongs-to-collection');
      const s = c.find((x) => refine(doc, x, 'collection-type') === 'series') || c.find((x) => !refine(doc, x, 'collection-type'));
      if (s) { m.series = txt(s); m.index = U.toNumber(refine(doc, s, 'group-position')); }
    }
    const ids = [];
    for (const el of dc(doc, 'identifier')) {
      const i = O.ident(el);
      if (i.kind === 'isbn') m.isbn = m.isbn || i.value;
      else if (i.kind === 'asin') m.asin = m.asin || i.value;
      else if (i.kind !== 'other') ids.push(i.kind + ':' + i.value);
    }
    if (!m.isbn) m.isbn = dc(doc, 'source').map((s) => U.isbn13(txt(s))).find(Boolean) || '';
    m.ids = [...new Set(ids)].join(', ');
    m.publisher = txt(dc(doc, 'publisher').find((e) => txt(e)));
    const dates = dc(doc, 'date').filter((d) => txt(d));
    const pub = dates.find((d) => /publication/i.test(O.attr(d, 'event'))) || dates.find((d) => !/modification|creation|conversion/i.test(O.attr(d, 'event')));
    m.date = U.date(txt(pub));
    m.language = U.lang(txt(dc(doc, 'language').find((e) => txt(e))));
    m.tags = [...new Set(dc(doc, 'subject').map(txt).filter(Boolean))].join(', ');
    m.rights = txt(dc(doc, 'rights').find((e) => txt(e)));
    const d = dc(doc, 'description').find((e) => e.textContent.trim());
    m.description = d ? U.htmlToText(d.textContent) : '';
    const r = named(doc, 'calibre:rating')[0];
    m.rating = r && parseFloat(r.getAttribute('content')) ? String(Math.round(parseFloat(r.getAttribute('content')) * 5) / 10) : '';
    const p = metas(doc).find((x) => /numberOfPages$/.test(x.getAttribute('property') || x.getAttribute('name') || ''));
    m.pages = p ? (txt(p) || p.getAttribute('content') || '').replace(/\D/g, '') : '';
    return m;
  };

  /* Write only the details that changed, so untouched data stays exactly as it was. */
  O.write = function (doc, meta, before) {
    const v3 = O.isV3(doc);
    const ch = (k) => (meta[k] || '') !== (before[k] || '');
    const setNamed = (name, value) => { named(doc, name).forEach((m) => m.remove()); if (value) O.addMeta(doc, { name, content: value }); };
    const one = (name, value) => { const e = dc(doc, name); e.slice(1).forEach((x) => O.drop(doc, x)); if (!value) { if (e[0]) O.drop(doc, e[0]); return null; } if (e[0]) { e[0].textContent = value; return e[0]; } return O.addDc(doc, name, value); };
    const withRef = (el, stem, prop, value, extra) => { if (!el.getAttribute('id')) el.setAttribute('id', O.newId(doc, stem)); return O.addMeta(doc, Object.assign({ refines: '#' + el.getAttribute('id'), property: prop }, extra || {}), value); };
    const clearRef = (el, prop) => refs(doc, el).filter((m) => m.getAttribute('property') === prop).forEach((m) => m.remove());

    if (ch('title') || ch('subtitle') || ch('titleSort')) {
      const all = dc(doc, 'title');
      const type = (t) => refine(doc, t, 'title-type');
      let main = all.find((t) => type(t) === 'main') || all.find((t) => !type(t)) || all[0];
      if (!main) main = O.addDc(doc, 'title', '');
      main.textContent = meta.title || 'Untitled';
      all.filter((t) => t !== main && (type(t) === 'subtitle' || !type(t))).forEach((t) => O.drop(doc, t));
      setNamed('calibre:title_sort', meta.titleSort);
      if (v3) {
        clearRef(main, 'file-as'); clearRef(main, 'title-type');
        withRef(main, 'title', 'title-type', 'main');
        if (meta.titleSort) withRef(main, 'title', 'file-as', meta.titleSort);
        if (meta.subtitle) { const s = doc.createElementNS(DC, 'dc:title'); s.textContent = meta.subtitle; main.after(s); withRef(s, 'subtitle', 'title-type', 'subtitle'); }
      } else setNamed('subtitle', meta.subtitle);
    }

    const person = (tag, name, role, sort) => {
      const e = O.addDc(doc, tag, name, v3 ? 'person' : '');
      if (v3) { withRef(e, 'person', 'role', role, { scheme: 'marc:relators' }); if (sort) withRef(e, 'person', 'file-as', sort); }
      else { e.setAttributeNS(OPF, 'opf:role', role); if (sort) e.setAttributeNS(OPF, 'opf:file-as', sort); }
    };
    const roleOf = (el) => (O.attr(el, 'role') || refine(doc, el, 'role')).toLowerCase();
    if (ch('authors') || ch('authorSort')) {
      dc(doc, 'creator').filter((e) => !roleOf(e) || roleOf(e) === 'aut').forEach((e) => O.drop(doc, e));
      const names = U.splitAuthors(meta.authors), sorts = U.splitAuthors(meta.authorSort);
      names.forEach((n, i) => person('creator', n, 'aut', sorts.length === names.length ? sorts[i] : i === 0 ? meta.authorSort : ''));
    }
    for (const role in ROLES) {
      if (!ch(ROLES[role])) continue;
      [...dc(doc, 'creator'), ...dc(doc, 'contributor')].filter((e) => roleOf(e) === role).forEach((e) => O.drop(doc, e));
      U.splitAuthors(meta[ROLES[role]]).forEach((n) => person(v3 ? 'creator' : 'contributor', n, role, U.authorSort(n)));
    }

    if (ch('series') || ch('index')) {
      metas(doc).filter((m) => m.getAttribute('property') === 'belongs-to-collection' && /^(series)?$/.test(refine(doc, m, 'collection-type'))).forEach((m) => O.drop(doc, m));
      const idx = meta.series ? U.toNumber(meta.index) || '1' : '';
      setNamed('calibre:series', meta.series); setNamed('calibre:series_index', idx);
      if (v3 && meta.series) {
        const c = O.addMeta(doc, { property: 'belongs-to-collection', id: O.newId(doc, 'series') }, meta.series);
        withRef(c, 'series', 'collection-type', 'series'); withRef(c, 'series', 'group-position', idx);
      }
    }

    const uid = doc.documentElement.getAttribute('unique-identifier');
    const addId = (scheme, v2name, value) => { const e = O.addDc(doc, 'identifier', v3 ? (scheme === 'isbn' ? 'urn:isbn:' : scheme + ':') + value : value); if (!v3) e.setAttributeNS(OPF, 'opf:scheme', v2name); };
    // The book's own unique ID is never touched: font scrambling and reading positions depend on it.
    const dropIds = (test) => dc(doc, 'identifier').filter((e) => e.getAttribute('id') !== uid && test(O.ident(e))).forEach((e) => O.drop(doc, e));
    const holds = (kind, value) => dc(doc, 'identifier').some((e) => { const i = O.ident(e); return i.kind === kind && i.value === value; });
    if (ch('isbn')) { dropIds((i) => i.kind === 'isbn'); const v = U.isbn13(meta.isbn); if (v && !holds('isbn', v)) addId('isbn', 'ISBN', v); }
    if (ch('asin')) { dropIds((i) => i.kind === 'asin'); if (meta.asin && !holds('asin', meta.asin)) addId('mobi-asin', 'MOBI-ASIN', meta.asin); }
    if (ch('ids')) {
      dropIds((i) => !['isbn', 'asin', 'other'].includes(i.kind));
      for (const part of meta.ids.split(/\s*,\s*/)) { const m = part.match(/^([a-z][a-z0-9_-]*):(.+)$/i); if (m && !holds(m[1].toLowerCase(), m[2])) addId(m[1].toLowerCase(), m[1].toUpperCase(), m[2]); }
    }

    if (ch('publisher')) one('publisher', meta.publisher);
    if (ch('rights')) one('rights', meta.rights);
    if (ch('language')) one('language', meta.language || 'und');
    if (ch('date')) {
      dc(doc, 'date').filter((d) => v3 || !/modification|creation|conversion/i.test(O.attr(d, 'event'))).forEach((d) => O.drop(doc, d));
      if (meta.date) { const d = O.addDc(doc, 'date', meta.date); if (!v3) d.setAttributeNS(OPF, 'opf:event', 'publication'); }
    }
    if (ch('tags')) { dc(doc, 'subject').forEach((e) => O.drop(doc, e)); [...new Set(meta.tags.split(/\s*,\s*/).filter(Boolean))].forEach((t) => O.addDc(doc, 'subject', t)); }
    if (ch('description')) {
      const paras = meta.description.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
      one('description', paras.length > 1 ? paras.map((p) => '<p>' + U.esc(p).replace(/&quot;/g, '"').replace(/\n/g, '<br/>') + '</p>').join('') : paras[0] || '');
    }
    if (ch('rating')) setNamed('calibre:rating', meta.rating ? String(Math.min(10, parseFloat(meta.rating) * 2)) : '');
    if (ch('pages')) {
      metas(doc).filter((x) => /numberOfPages$/.test(x.getAttribute('property') || x.getAttribute('name') || '')).forEach((x) => x.remove());
      if (meta.pages) { if (v3) O.addMeta(doc, { property: 'schema:numberOfPages' }, meta.pages); else O.addMeta(doc, { name: 'schema:numberOfPages', content: meta.pages }); }
    }
  };
})();
