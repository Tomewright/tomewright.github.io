/* The repair pass. open(file) checks a book, fixes what it can in memory and
   lists every problem in plain words. build() writes the finished ePub. */
(function () {
  'use strict';
  const R = window.Tomewright, U = R.util, Z = R.zip, M = R.markup, O = R.opf;
  const P = (R.repair = {});
  const XHTML = 'http://www.w3.org/1999/xhtml', OPS = 'http://www.idpf.org/2007/ops', NCX = 'http://www.daisy.org/z3986/2005/ncx/';
  const TYPES = { xhtml: 'application/xhtml+xml', html: 'application/xhtml+xml', htm: 'application/xhtml+xml', xml: 'application/xhtml+xml', css: 'text/css', ncx: 'application/x-dtbncx+xml', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ttf: 'application/vnd.ms-opentype', otf: 'application/vnd.ms-opentype', woff: 'application/font-woff', woff2: 'font/woff2', js: 'text/javascript', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4', smil: 'application/smil+xml', pls: 'application/pls+xml' };
  const JUNK = /(^|\/)(__MACOSX(\/|$)|\.DS_Store$|Thumbs\.db$|desktop\.ini$|\._[^/]+$|iTunesMetadata(-original)?\.plist$|iTunesArtwork$)/i;
  const FONT_ALGO = /idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/;

  P.sniff = function (d) {
    if (!d || d.length < 8) return '';
    if (d[0] === 0xff && d[1] === 0xd8) return 'image/jpeg';
    if (d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e) return 'image/png';
    if (d[0] === 0x47 && d[1] === 0x49 && d[2] === 0x46) return 'image/gif';
    if (d[0] === 0x52 && d[1] === 0x49 && d[8] === 0x57 && d[9] === 0x45) return 'image/webp';
    return '';
  };

  class Stop extends Error {}
  const plural = (n, a, b) => n + ' ' + (n === 1 ? a : b || a + 's');

  class Book {
    constructor(name) { this.fileName = name; this.files = new Map(); this.issues = []; this.edited = new Set(); }
    note(level, text, detail) { this.issues.push({ level, text, detail: detail || '' }); }
    fixed(t, d) { this.note('fixed', t, d); }
    warn(t, d) { this.note('warn', t, d); }
    data(path) { const f = this.files.get(path); if (!f) return null; if (!f.data) { const r = f.entry.read(); return r.data; } return f.data; }
    put(path, content) { const d = typeof content === 'string' ? new TextEncoder().encode(content) : content; this.files.set(path, { data: d }); }
    text(path) { const d = this.data(path); return d ? M.decode(d).text : ''; }
  }

  /* ---------- the archive ---------- */
  async function unpack(book, u8, depth) {
    if (!u8.length) throw new Stop('This file is empty (0 bytes). The download or copy never finished, so there is nothing to recover.');
    const zip = Z.read(u8);
    if (!zip) {
      const head = new TextDecoder('windows-1252').decode(u8.subarray(0, 200)).trim();
      if (head.startsWith('%PDF')) throw new Stop('This is a PDF renamed to .epub. Rename it to .pdf, or convert it with Calibre.');
      if (new TextDecoder().decode(u8.subarray(60, 68)) === 'BOOKMOBI') throw new Stop('This is a Kindle (MOBI/AZW) file renamed to .epub. Convert it with Calibre first.');
      if (/^Rar!/.test(head)) throw new Stop('This is a RAR archive renamed to .epub. Unpack it first; the book may be inside.');
      if (/^(<!doctype html|<html)/i.test(head)) throw new Stop('This is a saved web page, not a book. The download probably returned an error page. Download the book again.');
      if (u8.every((b) => b === 0)) throw new Stop('This file is full of zeros, which happens when a copy or download fails. There is nothing to recover.');
      throw new Stop('No ePub content was found in this file. It is either a different format or damaged beyond repair.');
    }
    if (zip.scanned) book.fixed('Rebuilt the archive index', 'The file’s table of contents was missing or damaged, usually because a download was cut short. Files were recovered one by one.');
    else if (zip.shift) book.fixed('Removed stray data before the archive', plural(zip.shift, 'byte'));

    const found = new Map(), bad = [], junk = [];
    let slash = false, dupes = 0, last = performance.now();
    for (const e of zip.entries) {
      let name = e.name;
      if (/[\\]/.test(name)) { slash = true; name = name.replace(/\\/g, '/'); }
      if (name.endsWith('/')) continue;
      const clean = U.normPath(name);
      if (!clean) continue;
      if (JUNK.test(clean)) { junk.push(clean); continue; }
      const r = e.read();
      if (r.state === 'locked') throw new Stop('This archive is password-protected, so it cannot be read or repaired here.');
      const prev = found.get(clean);
      if (prev) { dupes++; if (prev.state === 'ok' && r.state !== 'ok') continue; }
      found.set(clean, { state: r.state, f: r.state === 'ok' ? { entry: e } : { data: r.data } });
      if (performance.now() - last > 30) { await U.sleep(0); last = performance.now(); }
    }
    const first = zip.entries[0];
    book.badMime = !(first && first.name === 'mimetype' && first.method === 0 && (!first.lead || (first.lead.off === 0 && !first.lead.extra)));

    // An ePub zipped inside another zip
    const names = [...found.keys()];
    const inner = names.filter((n) => /\.epub$/i.test(n));
    if (inner.length === 1 && !names.some((n) => /\.opf$/i.test(n)) && depth < 2) {
      book.fixed('Unwrapped a book zipped inside another archive', inner[0]);
      const f = found.get(inner[0]).f;
      return unpack(book, f.data || f.entry.read().data, depth + 1);
    }
    // Everything sitting inside one extra folder
    let prefix = '';
    if (!found.has('META-INF/container.xml')) {
      const c = names.find((n) => /\/META-INF\/container\.xml$/i.test(n));
      const mt = names.find((n) => /^[^/]+\/mimetype$/.test(n));
      if (c) prefix = c.slice(0, -'META-INF/container.xml'.length); else if (mt) prefix = U.dir(mt);
      if (prefix) book.fixed('Moved the book out of an extra folder', prefix);
    }
    const lost = [], hurt = [];
    book.partial = new Set();
    for (const [n, v] of found) {
      if (prefix && !n.startsWith(prefix)) continue;
      const path = n.slice(prefix.length);
      if (v.state !== 'ok') { if (!v.f.data.length) { lost.push(path); if (!/\.(x?html?|opf|ncx)$/i.test(path)) continue; } else if (v.state === 'partial') { hurt.push(path); book.partial.add(path); } else bad.push(path); }
      book.files.set(path, v.f);
    }
    if (slash) book.fixed('Corrected Windows-style folder names');
    if (junk.length) book.fixed('Removed ' + plural(junk.length, 'leftover system file'), junk.slice(0, 6).join(', '));
    if (dupes) book.fixed('Dropped ' + plural(dupes, 'duplicate entry', 'duplicate entries') + ' from the archive');
    if (bad.length) book.warn(plural(bad.length, 'file') + ' failed the integrity check but could still be read', bad.slice(0, 8).join(', '));
    if (hurt.length) book.warn(plural(hurt.length, 'file is', 'files are') + ' cut short. What survived was kept, the rest is lost', hurt.slice(0, 8).join(', '));
    if (lost.length) book.warn(plural(lost.length, 'file') + ' could not be recovered at all', lost.slice(0, 8).join(', '));
    if (!book.files.size) throw new Stop('The archive opened but contains no book files.');
  }

  function checkDrm(book) {
    const enc = book.files.has('META-INF/encryption.xml') ? book.text('META-INF/encryption.xml') : '';
    const algos = [...enc.matchAll(/EncryptionMethod[^>]*Algorithm\s*=\s*["']([^"']+)/g)].map((m) => m[1]);
    book.scrambledFonts = algos.some((a) => FONT_ALGO.test(a));
    if (algos.some((a) => !FONT_ALGO.test(a)) || book.files.has('META-INF/sinf.xml') || book.files.has('META-INF/license.lcpl')) {
      throw new Stop('This book is locked with DRM (copy protection), which is why readers call it damaged. Tomewright does not remove DRM. Open it in the app or shop it came from.');
    }
  }

  const byNature = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  const isDoc = (p) => /\.(xhtml|html?|xht)$/i.test(p);
  const findPath = function (book, want) {
    if (book.files.has(want)) return want;
    const lw = want.toLowerCase();
    let hits = [...book.files.keys()].filter((p) => p.toLowerCase() === lw);
    if (!hits.length) { const b = U.base(lw); hits = [...book.files.keys()].filter((p) => U.base(p).toLowerCase() === b && !p.startsWith('META-INF/')); }
    return hits.length === 1 ? hits[0] : '';
  };

  /* ---------- container.xml and the package file ---------- */
  function locatePackage(book) {
    const C = 'META-INF/container.xml';
    let path = '';
    if (book.files.has(C)) { const m = book.text(C).match(/full-path\s*=\s*["']([^"']+)["']/); if (m) path = U.normPath(U.unpct(m[1])); }
    const ok = path && book.files.has(path) && (() => { const d = M.decode(book.data(C)), r = M.xml(d.text); return r.doc && !r.fixed && !d.converted; })();
    if (ok) return path;
    const opfs = [...book.files.keys()].filter((p) => /\.opf$/i.test(p)).sort((a, b) => book.data(b).length - book.data(a).length);
    const found = (path && findPath(book, path)) || opfs[0] || '';
    if (!book.files.has(C)) book.fixed('Created the missing container file', 'Readers use it to find the book. Without it they report “invalid ePub”.');
    else book.fixed('Corrected the container file', path && !book.files.has(path) ? 'It pointed to ' + path + ', which does not exist.' : 'Strict readers could not read it.');
    const target = found || (([...book.files.keys()].filter(isDoc)[0] || '').includes('/') ? U.dir([...book.files.keys()].filter(isDoc)[0]) : '') + 'content.opf';
    book.put(C, '<?xml version="1.0" encoding="UTF-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n  <rootfiles>\n    <rootfile full-path="' + U.esc(target) + '" media-type="application/oebps-package+xml"/>\n  </rootfiles>\n</container>\n');
    return target;
  }

  const shell = (v) => '<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="' + O.OPF + '" version="' + v + '" unique-identifier="uid"><metadata xmlns:dc="' + O.DC + '" xmlns:opf="' + O.OPF + '"></metadata><manifest></manifest><spine></spine></package>';

  /* Salvage tags out of a package file that no parser will accept. */
  function salvage(text) {
    const v = /version\s*=\s*["']3/.test(text) ? '3.0' : '2.0';
    const doc = M.parse(shell(v)), root = doc.documentElement;
    const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/g)].map((m) => [m[1], U.htmlToText(m[2] || m[3] || '')]));
    const md = O.child(root, 'metadata'), mf = O.child(root, 'manifest'), sp = O.child(root, 'spine');
    const uid = (text.match(/unique-identifier\s*=\s*["']([^"']+)/) || [])[1];
    if (uid) root.setAttribute('unique-identifier', uid);
    for (const m of text.matchAll(/<dc:(\w+)([^>]*)>([\s\S]*?)<\/dc:\1\s*>/gi)) {
      const e = doc.createElementNS(O.DC, 'dc:' + m[1].toLowerCase()), a = attrs(m[2]);
      for (const k in a) { if (k === 'id') e.setAttribute('id', a[k]); else if (/^opf:/.test(k)) e.setAttributeNS(O.OPF, k, a[k]); }
      e.textContent = U.htmlToText(m[3]); md.append(e);
    }
    const copy = (re, name, into, need) => { for (const m of text.matchAll(re)) { const a = attrs(m[1]); if (!need.some((k) => a[k])) continue; const e = doc.createElementNS(O.OPF, name); for (const k in a) if (!k.includes(':')) e.setAttribute(k, a[k]); if (m[2]) e.textContent = U.htmlToText(m[2]); into.append(e); } };
    copy(/<(?:opf:)?meta\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([^<]*)<\/)/g, 'meta', md, ['name', 'property']);
    copy(/<(?:opf:)?item\b([^>]*)>/g, 'item', mf, ['href']);
    copy(/<(?:opf:)?itemref\b([^>]*)>/g, 'itemref', sp, ['idref']);
    const toc = (text.match(/<spine[^>]*\btoc\s*=\s*["']([^"']+)/) || [])[1];
    if (toc) sp.setAttribute('toc', toc);
    return doc;
  }

  function loadPackage(book, path) {
    book.opfPath = path; book.opfDir = U.dir(path);
    const raw = book.files.has(path) ? book.text(path) : '';
    if (!raw.trim()) {
      const docs = [...book.files.keys()].filter(isDoc);
      if (!docs.length) throw new Stop('The archive opened, but it contains no readable pages and no package file, so there is no book to rebuild.');
      const v3 = docs.slice(0, 4).some((d) => /epub:type|<!DOCTYPE html>/i.test(book.text(d).slice(0, 4000)));
      book.fixed('Rebuilt the missing package file', 'It lists every page and the reading order. Pages were ordered by file name, so check the chapter order.');
      return M.parse(shell(v3 ? '3.0' : '2.0'));
    }
    const r = M.xml(raw);
    let doc = r.doc;
    if (doc && !(doc.documentElement.localName === 'package' && doc.documentElement.namespaceURI === O.OPF && O.child(doc.documentElement, 'manifest'))) doc = null;
    if (!doc) { book.fixed('Rebuilt the damaged package file', 'It was not valid XML. Details, page list and reading order were salvaged from it.'); return salvage(r.text || raw); }
    if (r.fixed) book.fixed('Repaired errors in the package file', 'It contained invalid characters or undeclared names.');
    return doc;
  }

  function fixPackage(book) {
    const doc = book.opf, root = doc.documentElement;
    const mk = (name) => doc.createElementNS(O.OPF, name);
    let md = O.child(root, 'metadata'), mf = O.child(root, 'manifest'), sp = O.child(root, 'spine');
    if (!md) { md = mk('metadata'); root.prepend(md); book.fixed('Added the missing details section'); }
    if (!sp) { sp = mk('spine'); mf.after(sp); }
    const ver = root.getAttribute('version') || '';
    if (!/^(2\.0|3\.\d)$/.test(ver)) { root.setAttribute('version', O.kids(mf).some((i) => /\bnav\b/.test(i.getAttribute('properties') || '')) ? '3.0' : '2.0'); book.fixed('Set the ePub version', ver ? 'It said “' + ver + '”.' : 'It was missing.'); }
    const v3 = O.isV3(doc);
    for (const w of O.kids(md).filter((e) => /^(dc-metadata|x-metadata)$/.test(e.localName))) { O.kids(w).forEach((c) => md.insertBefore(c, w)); w.remove(); }

    // --- manifest
    const ids = new Map(), byPath = new Map(), rename = new Map();
    let gone = [], moved = [], typed = 0, dup = 0, reid = 0;
    const refAttrs = (from, to) => { doc.querySelectorAll('[idref],[fallback],[media-overlay],[toc]').forEach((e) => ['idref', 'fallback', 'media-overlay', 'toc'].forEach((a) => { if (e.getAttribute(a) === from) e.setAttribute(a, to); })); O.kids(md).forEach((m) => { if (m.getAttribute('refines') === '#' + from) m.setAttribute('refines', '#' + to); if (m.getAttribute('name') === 'cover' && m.getAttribute('content') === from) m.setAttribute('content', to); }); };
    for (const it of O.kids(mf)) {
      if (it.localName !== 'item') { it.remove(); continue; }
      const href = it.getAttribute('href') || '';
      if (/^[a-z][a-z0-9+.-]*:/i.test(href)) { if (it.getAttribute('id')) ids.set(it.getAttribute('id'), it); continue; }
      const want = U.resolve(book.opfDir, href);
      let path = href ? findPath(book, want) : '';
      const id = it.getAttribute('id') || '';
      if (!path || path === book.opfPath) { gone.push(href || '(no name)'); [...sp.children].filter((r) => r.getAttribute('idref') === id).forEach((r) => r.remove()); it.remove(); continue; }
      if (path !== want) { moved.push(U.base(path)); it.setAttribute('href', U.relative(book.opfDir, path)); }
      if (byPath.has(path)) { dup++; if (id && id !== byPath.get(path).getAttribute('id')) refAttrs(id, byPath.get(path).getAttribute('id')); it.remove(); continue; }
      let nid = id;
      if (!/^[A-Za-z_][\w.-]*$/.test(id.replace(/[^\x00-\x7f]/g, 'a')) || ids.has(id)) {
        nid = (id || U.base(path)).replace(/[^\w.-]/g, '_').replace(/^(?![A-Za-z_])/, 'x');
        while (ids.has(nid) || doc.querySelector('[id="' + nid + '"]')) nid += '_';
        if (id && !ids.has(id)) refAttrs(id, nid);
        it.setAttribute('id', nid); reid++;
      }
      ids.set(nid, it); byPath.set(path, it);
      const mt = (it.getAttribute('media-type') || '').trim(), real = /^image\//.test(TYPES[U.ext(path)] || mt) && U.ext(path) !== 'svg' ? P.sniff(book.data(path)) : '';
      const should = real || TYPES[U.ext(path)] || '';
      if (should && mt !== should && (!mt || real || /^(text\/html|text\/x-oeb1-document|text\/x-oeb1-css|application\/octet-stream|text\/xml|application\/xml|text\/plain)$/.test(mt)) && !(U.ext(path) === 'xml' && mt)) { it.setAttribute('media-type', should); typed++; }
      else if (!mt) { it.setAttribute('media-type', 'application/octet-stream'); typed++; }
    }
    if (gone.length) book.fixed('Removed ' + plural(gone.length, 'entry', 'entries') + ' for files that do not exist', gone.slice(0, 8).join(', '));
    if (moved.length) book.fixed('Corrected ' + plural(moved.length, 'file path'), moved.slice(0, 8).join(', '));
    if (dup) book.fixed('Removed ' + plural(dup, 'duplicate file listing'));
    if (reid) book.fixed('Repaired ' + plural(reid, 'invalid internal ID'));
    if (typed) book.fixed('Corrected the file type of ' + plural(typed, 'file'));

    const add = (path, type, props) => { const it = mk('item'); let id = ('x_' + U.base(path)).replace(/[^\w.-]/g, '_'); while (ids.has(id)) id += '_'; it.setAttribute('id', id); it.setAttribute('href', U.relative(book.opfDir, path)); it.setAttribute('media-type', type); if (props) it.setAttribute('properties', props); mf.append(it); ids.set(id, it); byPath.set(path, it); return it; };
    const extra = [...book.files.keys()].filter((p) => !byPath.has(p) && p !== 'mimetype' && p !== book.opfPath && !p.startsWith('META-INF/') && TYPES[U.ext(p)] && !/\.(xml|js)$/i.test(p));
    extra.forEach((p) => add(p, P.sniff(book.data(p)) || TYPES[U.ext(p)]));
    if (extra.length) book.fixed('Listed ' + plural(extra.length, 'file') + ' the book had left out', extra.slice(0, 8).map(U.base).join(', '));

    // --- reading order
    const seen = new Set();
    let badRefs = 0;
    for (const r of [...sp.children]) { const id = r.getAttribute('idref'); if (r.localName !== 'itemref' || !ids.has(id) || seen.has(id)) { r.remove(); badRefs++; } else seen.add(id); }
    if (badRefs) book.fixed('Removed ' + plural(badRefs, 'broken reading-order entry', 'broken reading-order entries'));
    const docs = [...byPath].filter(([, it]) => /xhtml|x-dtbook/.test(it.getAttribute('media-type')));
    if (!sp.children.length) {
      if (!docs.length) throw new Stop('The archive opened, but every readable page is missing, so there is no book to rebuild.');
      docs.sort((a, b) => byNature(a[0], b[0])).filter(([, it]) => !/\bnav\b/.test(it.getAttribute('properties') || '')).forEach(([, it]) => { const r = mk('itemref'); r.setAttribute('idref', it.getAttribute('id')); sp.append(r); });
      book.fixed('Rebuilt the reading order', 'Pages were ordered by file name, so check the chapter order.');
    }
    const guide = O.child(root, 'guide');
    if (guide) { let n = 0; O.kids(guide).forEach((r) => { if (!book.files.has(U.resolve(book.opfDir, r.getAttribute('href') || ''))) { r.remove(); n++; } }); if (!guide.children.length) guide.remove(); if (n) book.fixed('Removed ' + plural(n, 'broken guide link')); }

    // --- identifiers and required details
    let n = 0;
    for (const e of O.kids(md)) if (e.namespaceURI === O.DC && !e.textContent.trim()) { O.drop(doc, e); n++; }
    if (n) book.fixed('Removed ' + plural(n, 'empty detail'));
    const idents = O.kids(md).filter((e) => e.localName === 'identifier');
    const uid = root.getAttribute('unique-identifier');
    let u = idents.find((e) => uid && e.getAttribute('id') === uid);
    if (!u) {
      u = idents.find((e) => /uuid|urn:/i.test(e.textContent)) || idents[0];
      if (!u) { u = O.addDc(doc, 'identifier', 'urn:uuid:' + U.uuid()); book.fixed('Added a missing unique ID'); } else book.fixed('Linked the book to its unique ID');
      if (!u.getAttribute('id')) u.setAttribute('id', O.newId(doc, 'uid'));
      root.setAttribute('unique-identifier', u.getAttribute('id'));
    }
    const twice = new Set();
    let same = 0; // the book's own unique ID is left out of this
    for (const e of idents.filter((x) => x !== u && x.parentNode)) { const i = O.ident(e), k = i.kind + ' ' + O.attr(e, 'scheme').toLowerCase() + ' ' + i.value; if (twice.has(k)) { O.drop(doc, e); same++; } else twice.add(k); }
    if (same) book.fixed('Removed ' + plural(same, 'duplicate ID'));
    book.uid = U.squash(u.textContent);
    if (v3) { // ePub 3 does not allow the old opf: attributes
      let old = 0;
      for (const e of O.kids(md).filter((x) => x.namespaceURI === O.DC)) for (const a of [...e.attributes]) if (a.namespaceURI === O.OPF || /^opf:/.test(a.name)) {
        if (/^(role|file-as)$/.test(a.localName.replace('opf:', '')) && !O.kids(md).some((m) => m.getAttribute('refines') === '#' + e.getAttribute('id') && m.getAttribute('property') === a.localName)) {
          if (!e.getAttribute('id')) e.setAttribute('id', O.newId(doc, 'dc'));
          O.addMeta(doc, Object.assign({ refines: '#' + e.getAttribute('id'), property: a.localName }, a.localName === 'role' ? { scheme: 'marc:relators' } : {}), a.value);
        }
        if (a.localName === 'scheme' && !/^(urn:|[a-z-]+:)/i.test(e.textContent.trim()) && e.getAttribute('id') !== root.getAttribute('unique-identifier')) e.textContent = (/^isbn$/i.test(a.value) ? 'urn:isbn:' : a.value.toLowerCase() + ':') + e.textContent.trim();
        e.removeAttributeNode(a); old++;
      }
      if (old) book.fixed('Converted old-style details to the ePub 3 form');
      const dates = O.kids(md).filter((e) => e.localName === 'date' && e.namespaceURI === O.DC);
      dates.slice(1).forEach((d) => O.drop(doc, d));
    }
    const dt = O.kids(md).find((e) => e.localName === 'date' && e.namespaceURI === O.DC);
    if (dt && !/^\d{4}(-\d\d(-\d\d(T.*)?)?)?$/.test(dt.textContent.trim())) { const d = U.date(dt.textContent); if (d) dt.textContent = d; else O.drop(doc, dt); book.fixed('Corrected an invalid date'); }
    book.byPath = byPath; book.addItem = add; book.spine = sp; book.v3 = v3;
  }

  /* ---------- pages ---------- */
  async function fixPages(book) {
    const counts = {}, lost = new Set(), relinked = new Set(), hopeless = [], rebuilt = [], empty = [];
    const tally = (k) => { counts[k] = (counts[k] || 0) + 1; };
    const title = (O.read(book.opf).title || '').slice(0, 120);
    book.pages = new Map();
    let last = performance.now(), deadLinks = 0;
    for (const [path, it] of book.byPath) {
      if (it.getAttribute('media-type') !== 'application/xhtml+xml') continue;
      const raw = book.data(path);
      const r = M.page(raw, book.v3, title, book.partial.has(path));
      let t = r.now;
      r.notes.forEach((k) => { if (k === 'hopeless') hopeless.push(path); else if (k === 'rebuilt') rebuilt.push(U.base(path)); else tally(k); });
      const dir = U.dir(path);
      let t2 = t.replace(/(\s(?:src|href|xlink:href|poster)\s*=\s*)(["'])([^"']*)\2/gi, (all, pre, q, val) => {
        const v = val.replace(/&amp;/g, '&');
        if (!v || v[0] === '#' || /^[a-z][a-z0-9+.-]*:/i.test(v)) return all;
        const target = U.resolve(dir, v);
        if (!target || book.files.has(target)) return v.includes('\\') ? pre + q + v.replace(/\\/g, '/') + q : all;
        const hit = findPath(book, target);
        if (hit) { relinked.add(U.base(hit)); return pre + q + U.esc(U.relative(dir, hit) + (v.includes('#') ? v.slice(v.indexOf('#')) : '')) + q; }
        if (isDoc(target)) deadLinks++; else if (U.ext(target) !== 'css') lost.add(U.base(target));
        return all;
      }).replace(/<link\b[^>]*>(?:\s*<\/link>)?/gi, (tag) => { const h = (tag.match(/\shref\s*=\s*["']([^"']*)/) || [])[1]; return h && /stylesheet/i.test(tag) && !/^[a-z]+:/i.test(h) && !book.files.has(U.resolve(dir, h.replace(/&amp;/g, '&'))) ? (tally('css'), '') : tag; });
      if (/<img\b/i.test(t2)) t2 = t2.replace(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => { if (/\salt\s*=/i.test(tag)) return tag; tally('alt'); return tag.replace(/\s*\/?>$/, ' alt=""' + (/\/>$/.test(tag) ? '/>' : '>')); });
      if (t2 !== t || r.text !== null) {
        const wide = /^<\?xml[^>]*encoding=["'](?!utf-8)/i.test(t2);
        book.put(path, wide ? M.setDecl(t2) : t2);
      }
      const body = r.doc && r.doc.getElementsByTagNameNS(XHTML, 'body')[0];
      const text = body ? U.squash(body.textContent) : '';
      if (body && !text && !body.querySelector('img,image,svg,video,audio,object') && !raw.length) empty.push(U.base(path));
      const h = body && [...body.querySelectorAll('h1,h2,h3')].map((e) => U.squash(e.textContent)).find(Boolean);
      const img = body && body.querySelector('img,image');
      book.pages.set(path, { text: text.slice(0, 6000), len: text.length, heading: h || '', title: U.squash((r.doc && r.doc.title) || (r.doc && r.doc.querySelector('title') && r.doc.querySelector('title').textContent) || ''), img: img ? U.resolve(dir, img.getAttribute('src') || img.getAttribute('xlink:href') || img.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '') : '', lang: r.doc ? r.doc.documentElement.getAttribute('xml:lang') || r.doc.documentElement.getAttribute('lang') || '' : '', nav: !!(r.doc && /epub:type\s*=\s*["'][^"']*\btoc\b/.test(t)) });
      if (book.v3) { // properties readers rely on
        const props = new Set((it.getAttribute('properties') || '').split(/\s+/).filter(Boolean)), size = props.size;
        if (r.doc && r.doc.getElementsByTagNameNS('http://www.w3.org/2000/svg', 'svg').length) props.add('svg');
        if (r.doc && r.doc.getElementsByTagNameNS('http://www.w3.org/1998/Math/MathML', 'math').length) props.add('mathml');
        if (r.doc && r.doc.querySelector('script:not([type]),script[type*="javascript"]')) props.add('scripted');
        if (props.size !== size) it.setAttribute('properties', [...props].join(' '));
      }
      if (performance.now() - last > 30) { await U.sleep(0); last = performance.now(); }
    }
    if (rebuilt.length) book.fixed('Repaired broken markup in ' + plural(rebuilt.length, 'page'), 'Strict readers stop at the first unclosed tag. ' + rebuilt.slice(0, 6).join(', '));
    const say = { entities: ['Fixed invalid characters in', 'Unescaped “&” signs or undefined codes such as &nbsp;.'], encoding: ['Converted the text encoding of', 'Saved as UTF-8 so accents and quotes show correctly.'], stray: ['Removed invisible junk characters from', ''], namespace: ['Added a missing declaration to', 'Readers need it to treat the file as a page.'], doctype: ['Corrected the document type of', ''], title: ['Added a missing title to', ''], css: ['Removed links to missing stylesheets from', ''] };
    if (counts.alt) book.fixed('Added the required description tag to ' + plural(counts.alt, 'picture'));
    for (const k in say) if (counts[k]) book.fixed(say[k][0] + ' ' + plural(counts[k], 'page'), say[k][1]);
    if (relinked.size) book.fixed('Reconnected ' + plural(relinked.size, 'misplaced file'), [...relinked].slice(0, 8).join(', '));
    if (hopeless.length) book.warn(plural(hopeless.length, 'page') + ' could not be repaired', hopeless.slice(0, 8).join(', '));
    if (empty.length) book.warn(plural(empty.length, 'page is', 'pages are') + ' blank because the text was lost', empty.slice(0, 8).join(', '));
    if (lost.size) book.warn(plural(lost.size, 'picture or resource is', 'pictures or resources are') + ' missing from the file', [...lost].slice(0, 8).join(', '));
    if (deadLinks) book.warn(plural(deadLinks, 'link points', 'links point') + ' to pages that are not in the book');
  }

  /* ---------- contents list ---------- */
  function outline(book) {
    const byId = new Map([...book.byPath].map(([p, it]) => [it.getAttribute('id'), p]));
    const bt = U.norm(O.read(book.opf).title);
    const list = [];
    [...book.spine.children].forEach((r) => {
      const p = byId.get(r.getAttribute('idref')), g = p && book.pages.get(p);
      if (!g || g.nav) return;
      const t = g.heading || (g.title && U.norm(g.title) !== bt && g.title !== 'Untitled' ? g.title : '');
      if (t) list.push({ path: p, text: t.slice(0, 150) }); else if (g.len > 400) list.push({ path: p, text: 'Section ' + (list.length + 1) });
    });
    if (!list.length) { const p = byId.get((book.spine.children[0] || { getAttribute: () => '' }).getAttribute('idref')); if (p) list.push({ path: p, text: 'Start' }); }
    return list;
  }

  function writeNcx(book, path, list) {
    const d = U.dir(path), title = O.read(book.opf).title || 'Untitled';
    book.put(path, '<?xml version="1.0" encoding="utf-8"?>\n<ncx xmlns="' + NCX + '" version="2005-1"><head><meta name="dtb:uid" content="' + U.esc(book.uid) + '"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>' + U.esc(title) + '</text></docTitle><navMap>' +
      list.map((e, i) => '<navPoint id="np' + (i + 1) + '" playOrder="' + (i + 1) + '"><navLabel><text>' + U.esc(e.text) + '</text></navLabel><content src="' + U.esc(U.relative(d, e.path) + (e.frag || '')) + '"/></navPoint>').join('') + '</navMap></ncx>\n');
  }
  function writeNav(book, path, list) {
    const d = U.dir(path);
    book.put(path, '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="' + XHTML + '" xmlns:epub="' + OPS + '"><head><title>Contents</title></head><body><nav epub:type="toc" id="toc"><h1>Contents</h1><ol>' +
      list.map((e) => '<li><a href="' + U.esc(U.relative(d, e.path) + (e.frag || '')) + '">' + U.esc(e.text) + '</a></li>').join('') + '</ol></nav></body></html>\n');
  }
  const unused = (book, name) => { let p = book.opfDir + name, n = 2; while (book.files.has(p)) p = book.opfDir + name.replace('.', '-' + n++ + '.'); return p; };

  function fixContents(book) {
    const items = [...book.byPath], root = book.opf.documentElement;
    let ncx = items.find(([, it]) => it.getAttribute('id') === book.spine.getAttribute('toc') && /ncx/.test(it.getAttribute('media-type') + it.getAttribute('href'))) || items.find(([p, it]) => /dtbncx/.test(it.getAttribute('media-type')) || U.ext(p) === 'ncx');
    let ncxList = [];
    if (ncx) {
      const [path, it] = ncx;
      const raw = M.decode(book.data(path)), old11 = /^\s*<\?xml\s+version\s*=\s*["'](?!1\.0)/.test(raw.text), r = M.xml(raw.text);
      const doc = r.doc && r.doc.getElementsByTagNameNS(NCX, 'navMap').length ? r.doc : null;
      let changed = !!(doc && (r.fixed || raw.converted)), dead = 0;
      if (changed) book.fixed('Repaired the contents list file', old11 ? 'It was marked as XML 1.1, which ePub does not allow. Kavita reports such books as damaged.' : 'It contained codes or characters that strict readers reject.');
      if (doc) {
        const d = U.dir(path);
        const pts = [...doc.getElementsByTagNameNS(NCX, 'navPoint')].reverse();
        const src = (p) => O.child(p, 'content');
        for (const p of pts) {
          const c = src(p), v = (c && c.getAttribute('src')) || '', target = U.resolve(d, v);
          if (v && book.files.has(target)) continue;
          const hit = v ? findPath(book, target) : '';
          if (hit) { c.setAttribute('src', U.relative(d, hit) + (v.includes('#') ? v.slice(v.indexOf('#')) : '')); changed = true; continue; }
          dead++; changed = true;
          const kid = O.child(p, 'navPoint');
          if (kid && src(kid) && c) c.setAttribute('src', src(kid).getAttribute('src')); else p.remove();
        }
        // Parts that strict readers insist on
        let odd = 0;
        const make = (n) => doc.createElementNS(NCX, n), all = (n) => [...doc.getElementsByTagNameNS(NCX, n)];
        const label = (e, words) => { let l = O.child(e, 'navLabel'); if (l && O.child(l, 'text')) return; if (!l) { l = make('navLabel'); e.prepend(l); } const x = make('text'); x.textContent = words; l.append(x); odd++; };
        const ids = new Set();
        all('navPoint').forEach((p, i) => { label(p, 'Section ' + (i + 1)); let id = p.getAttribute('id'); if (!id || ids.has(id)) { do id = 'np-' + i + '-' + ids.size; while (ids.has(id)); p.setAttribute('id', id); odd++; } ids.add(id); });
        all('meta').forEach((m) => { if (!m.getAttribute('name') || !m.hasAttribute('content')) { m.remove(); odd++; } });
        all('pageTarget').forEach((p, i) => { const c = O.child(p, 'content'); if (!c || !book.files.has(U.resolve(d, c.getAttribute('src') || ''))) { p.remove(); odd++; return; } label(p, String(i + 1)); if (!/^(front|normal|special)$/.test(p.getAttribute('type') || '')) { p.setAttribute('type', 'normal'); odd++; } });
        all('pageList').forEach((l) => { if (!O.child(l, 'pageTarget')) { l.remove(); odd++; } });
        if (odd) { changed = true; book.fixed('Completed ' + plural(odd, 'incomplete entry', 'incomplete entries') + ' in the contents list'); }
        const uidMeta = [...doc.getElementsByTagNameNS(NCX, 'meta')].find((m) => m.getAttribute('name') === 'dtb:uid');
        if (uidMeta && uidMeta.getAttribute('content') !== book.uid) { uidMeta.setAttribute('content', book.uid); changed = true; book.fixed('Matched the contents list to the book’s ID'); }
        if (dead) book.fixed('Removed ' + plural(dead, 'dead entry', 'dead entries') + ' from the contents list');
        ncxList = [...doc.getElementsByTagNameNS(NCX, 'navPoint')].map((p) => { const v = src(p).getAttribute('src'); return { path: U.resolve(d, v), frag: v.includes('#') ? v.slice(v.indexOf('#')) : '', text: U.squash((O.child(p, 'navLabel') || {}).textContent) || 'Section' }; });
        if (ncxList.length && changed) book.put(path, M.serialize(doc));
      }
      if (!ncxList.length) { ncxList = outline(book); writeNcx(book, path, ncxList); book.fixed('Rebuilt the contents list', plural(ncxList.length, 'entry', 'entries') + ' from the chapter headings.'); }
      if (it.getAttribute('media-type') !== TYPES.ncx) it.setAttribute('media-type', TYPES.ncx);
      if (book.spine.getAttribute('toc') !== it.getAttribute('id')) { book.spine.setAttribute('toc', it.getAttribute('id')); if (!book.v3) book.fixed('Connected the contents list to the book'); }
    } else if (book.spine.hasAttribute('toc')) book.spine.removeAttribute('toc');

    if (!book.v3) {
      if (!ncx) { const p = unused(book, 'toc.ncx'), list = outline(book); writeNcx(book, p, list); book.spine.setAttribute('toc', book.addItem(p, TYPES.ncx).getAttribute('id')); book.fixed('Created a missing contents list', plural(list.length, 'entry', 'entries') + ' from the chapter headings.'); }
      return;
    }
    const navs = items.filter(([, it]) => /(^|\s)nav(\s|$)/.test(it.getAttribute('properties') || ''));
    navs.slice(1).forEach(([, it]) => it.setAttribute('properties', it.getAttribute('properties').replace(/\bnav\b/, '').trim()));
    let nav = navs[0] || items.find(([p]) => book.pages.get(p) && book.pages.get(p).nav);
    const list = () => (ncxList.length ? ncxList : outline(book));
    if (!nav) { const p = unused(book, 'nav.xhtml'), l = list(); writeNav(book, p, l); book.addItem(p, TYPES.xhtml, 'nav'); book.fixed('Created a missing contents list', plural(l.length, 'entry', 'entries') + (ncxList.length ? ' copied from the older list.' : ' from the chapter headings.')); return; }
    if (!navs.length) { nav[1].setAttribute('properties', ((nav[1].getAttribute('properties') || '') + ' nav').trim()); book.fixed('Connected the contents list to the book'); }
    const doc = M.parse(book.text(nav[0]), 'application/xhtml+xml');
    const toc = doc && [...doc.getElementsByTagNameNS(XHTML, 'nav')].find((n) => /\btoc\b/.test(n.getAttributeNS(OPS, 'type') || n.getAttribute('epub:type') || ''));
    let shape = 0;
    if (toc) { // Every nav needs its own list, and every list item a link or label
      const direct = (e, ...n) => [...e.children].find((c) => n.includes(c.localName));
      for (const n of [...doc.getElementsByTagNameNS(XHTML, 'nav')]) { if (direct(n, 'ol')) continue; const inner = n.querySelector('ol'); shape++; if (inner) n.append(inner); else if (n !== toc) n.remove(); }
      for (const li of [...doc.querySelectorAll('nav li')]) {
        if (direct(li, 'a', 'span')) continue;
        shape++;
        const own = [...li.querySelectorAll('a,span')].find((x) => x.closest('li') === li && x.textContent.trim());
        if (own) { li.prepend(own); [...li.childNodes].forEach((x) => { if (x !== own && x.localName !== 'ol' && !x.textContent.trim()) x.remove(); }); }
        else { const words = U.squash([...li.childNodes].filter((x) => x.localName !== 'ol').map((x) => x.textContent).join(' ')); [...li.childNodes].forEach((x) => { if (x.localName !== 'ol') x.remove(); }); if (!words && !direct(li, 'ol')) { li.remove(); continue; } const s = doc.createElementNS(XHTML, 'span'); s.textContent = words || 'Section'; li.prepend(s); }
      }
    }
    if (!toc || !toc.querySelector('a[href]') || ![...toc.children].some((c) => c.localName === 'ol')) { const l = list(); writeNav(book, nav[0], l); book.fixed('Rebuilt the contents list', plural(l.length, 'entry', 'entries')); return; }
    let dead = 0;
    for (const a of [...doc.querySelectorAll('nav a[href]')].reverse()) {
      const v = a.getAttribute('href');
      if (/^([a-z]+:|#)/i.test(v) || book.files.has(U.resolve(U.dir(nav[0]), v))) continue;
      dead++;
      const li = a.closest('li');
      if (li && !li.querySelector('ol')) li.remove(); else { const s = doc.createElementNS(XHTML, 'span'); s.textContent = a.textContent; a.replaceWith(s); }
    }
    [...doc.querySelectorAll('nav ol')].reverse().forEach((o) => { if (!o.querySelector('li')) o.remove(); });
    if (shape) book.fixed('Corrected the layout of the contents list', 'Kavita rejects a book when a list or a label is missing here.');
    if (dead || shape) {
      if (!toc.querySelector('a[href]')) writeNav(book, nav[0], list()); else book.put(nav[0], M.serialize(doc).replace(/^(<\?xml[^>]*\?>\n)(?!<!DOCTYPE)/, '$1<!DOCTYPE html>\n'));
      if (dead) book.fixed('Removed ' + plural(dead, 'dead entry', 'dead entries') + ' from the contents list');
    }
    void root;
  }

  /* Any other XML file (page maps, display options, drawings) with a version strict readers refuse. */
  function fixOtherXml(book) {
    const hit = [];
    for (const p of [...book.files.keys()]) {
      if (!/\.(xml|xpgt|svg|smil|pls)$/i.test(p) || book.pages.has(p)) continue;
      const t = book.text(p);
      if (!/^\s*<\?xml\s+version\s*=\s*["'](?!1\.0)/.test(t)) continue;
      const n = M.setDecl(M.cleanText(t));
      if (M.parse(n)) { book.put(p, n); hit.push(U.base(p)); }
    }
    if (hit.length) book.fixed('Corrected the XML version of ' + plural(hit.length, 'file'), hit.slice(0, 6).join(', '));
  }

  /* ---------- cover ---------- */
  function fixCover(book) {
    const doc = book.opf, md = O.md(doc);
    const isImg = (p) => p && book.byPath.has(p) && /^image\//.test(book.byPath.get(p).getAttribute('media-type'));
    const byId = (id) => ([...book.byPath].find(([, it]) => it.getAttribute('id') === id) || [])[0];
    const meta = O.kids(md).filter((m) => (m.getAttribute('name') || '').toLowerCase() === 'cover');
    const prop = [...book.byPath].find(([, it]) => /\bcover-image\b/.test(it.getAttribute('properties') || ''));
    let path = prop && prop[0], how = '';
    if (!isImg(path)) { path = meta.map((m) => { const c = m.getAttribute('content') || ''; return byId(c) || findPath(book, U.resolve(book.opfDir, c)); }).map((p) => (isImg(p) ? p : p && book.pages.get(p) && book.pages.get(p).img)).find(isImg); }
    if (!isImg(path)) {
      const g = O.child(doc.documentElement, 'guide');
      const ref = g && O.kids(g).find((r) => /cover/i.test(r.getAttribute('type') || ''));
      const page = ref && book.pages.get(U.resolve(book.opfDir, ref.getAttribute('href') || ''));
      const first = book.pages.get(byId((book.spine.children[0] || doc.documentElement).getAttribute('idref')));
      path = [page && page.img, [...book.byPath.keys()].filter(isImg).find((p) => /cover|cvi/i.test(U.base(p) + book.byPath.get(p).getAttribute('id'))), first && first.len < 60 && first.img].find(isImg);
      how = 'found';
    }
    if (!isImg(path) || (book.data(path) || []).length < 100) { book.cover = ''; book.warn('There is no cover', 'Choose one with a match, or add your own picture.'); return; }
    if (how) book.fixed('Marked the cover so readers can find it', U.base(path));
    P.setCoverRefs(book, path);
  }
  P.setCoverRefs = function (book, path) {
    const it = book.byPath.get(path), md = O.md(book.opf);
    O.kids(md).filter((m) => (m.getAttribute('name') || '').toLowerCase() === 'cover').forEach((m) => m.remove());
    O.addMeta(book.opf, { name: 'cover', content: it.getAttribute('id') });
    for (const [p, x] of book.byPath) { const pr = new Set((x.getAttribute('properties') || '').split(/\s+/).filter(Boolean)); const had = pr.has('cover-image'); if (book.v3 && p === path) pr.add('cover-image'); else pr.delete('cover-image'); if (had !== pr.has('cover-image')) { if (pr.size) x.setAttribute('properties', [...pr].join(' ')); else x.removeAttribute('properties'); } }
    book.cover = path;
  };

  /* ---------- clues from the book's own text ---------- */
  function clues(book) {
    const byId = new Map([...book.byPath].map(([p, it]) => [it.getAttribute('id'), p]));
    const order = [...book.spine.children].map((r) => book.pages.get(byId.get(r.getAttribute('idref')))).filter(Boolean);
    const front = order.slice(0, 10).concat(order.slice(10).slice(-4)).map((p) => p.text).join('\n');
    const c = { isbns: U.findIsbns(front), rights: '', publisher: '', year: '' };
    const m = front.match(/(?:copyright\s*(?:©|\(c\))?|©)\s*(?:by\s+)?((?:19|20)\d\d)?[,\s]*(?:by\s+)?([\p{Lu}][^.\n©|]{2,60}?)?\s*(?=\.|\n|All rights|$|©|ISBN|Published|This )/iu);
    if (m && (m[1] || m[2])) { c.year = m[1] || ''; const who = U.squash(m[2]).replace(/^by\s+/i, ''); if (who && /^\p{Lu}/u.test(who)) c.rights = 'Copyright © ' + (m[1] ? m[1] + ' ' : '') + who; }
    const p = front.match(/\b(?:[Ff]irst\s+)?(?:[Pp]ublished|PUBLISHED)\s+(?:in\s+[^.\n]{0,40}?)?[Bb][Yy]\s+([\p{Lu}][\p{L}&'’ .-]{2,45}?)(?=\s*(?:,|\.|\n|\(|All rights|Copyright|in \d{4}|www|\d))/u);
    if (p) c.publisher = U.squash(p[1]);
    book.excerpt = order.map((x) => x.text).filter((t) => t.length > 80).join('\n\n').slice(0, 1800);
    const total = order.reduce((a, x) => a + x.len, 0);
    c.lang = U.guessLang(order.slice(2).map((x) => x.text).join(' ') || front) || order.map((x) => U.lang(x.lang)).find(Boolean) || '';
    c.chars = total;
    book.clues = c;
  }

  /* file -> Book (never throws for a bad book; book.dead holds the reason) */
  P.open = async function (file) {
    const book = new Book(file.name);
    try {
      await unpack(book, new Uint8Array(await file.arrayBuffer()), 0);
      checkDrm(book);
      const mt = book.files.has('mimetype') ? new TextDecoder().decode(book.data('mimetype')) : null;
      if (mt !== 'application/epub+zip') book.fixed(mt === null ? 'Added the missing ePub marker' : 'Corrected the ePub marker', 'Readers check this first and reject the file without it.');
      else if (book.badMime) book.fixed('Moved the ePub marker to the front of the file', 'Strict readers reject books where it is compressed or not first.');
      book.files.delete('mimetype');
      const path = locatePackage(book);
      book.opf = loadPackage(book, path);
      fixPackage(book);
      await fixPages(book);
      fixContents(book);
      fixOtherXml(book);
      fixCover(book);
      clues(book);
      const md = O.md(book.opf);
      const have = (n) => O.kids(md).some((e) => e.localName === n && e.namespaceURI === O.DC);
      if (!have('language') || !U.lang(O.kids(md).find((e) => e.localName === 'language').textContent)) {
        O.kids(md).filter((e) => e.localName === 'language').forEach((e) => O.drop(book.opf, e));
        O.addDc(book.opf, 'language', book.clues.lang || 'und'); book.fixed('Set the missing language', book.clues.lang ? U.langName(book.clues.lang) + ', judged from the text.' : 'It could not be worked out from the text.');
      } else { const l = O.kids(md).find((e) => e.localName === 'language'), n = U.lang(l.textContent); if (n !== l.textContent.trim()) { l.textContent = n; book.fixed('Corrected the language code'); } }
      if (!have('title')) { O.addDc(book.opf, 'title', U.fromFilename(file.name).title || 'Untitled'); book.fixed('Set the missing title from the file name'); book.madeTitle = true; }
      book.meta = O.read(book.opf);
    } catch (e) {
      if (!(e instanceof Stop)) console.error(e);
      book.dead = e instanceof Stop ? e.message : 'Something unexpected in this file stopped the repair (' + e.message + ').';
      book.meta = O.blank();
    }
    return book;
  };

  async function toType(data, type) {
    const bmp = await createImageBitmap(new Blob([data]));
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    const b = await new Promise((r) => c.toBlob(r, type, 0.92));
    return b && b.type === type ? new Uint8Array(await b.arrayBuffer()) : null;
  }
  async function putCover(book, data) {
    const type = P.sniff(data);
    if (!type) return;
    if (book.cover) {
      const old = book.byPath.get(book.cover).getAttribute('media-type');
      const same = old === type ? data : /jpeg|png/.test(old) ? await toType(data, old).catch(() => null) : null;
      if (same) { book.put(book.cover, same); return; } // same name, so cover pages keep working
    }
    const p = unused(book, 'cover-image.' + { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' }[type]);
    book.put(p, data); book.addItem(p, type); P.setCoverRefs(book, p);
  }

  /* Write the finished ePub. */
  P.build = async function (book, meta, coverData) {
    O.write(book.opf, meta, book.meta);
    if (coverData) await putCover(book, coverData);
    if (book.v3) {
      O.kids(O.md(book.opf)).filter((m) => m.getAttribute('property') === 'dcterms:modified' && !m.getAttribute('refines')).forEach((m) => m.remove());
      O.addMeta(book.opf, { property: 'dcterms:modified' }, new Date().toISOString().replace(/\.\d+Z/, 'Z'));
    }
    book.put(book.opfPath, M.serialize(book.opf));
    const files = [{ name: 'mimetype', data: new TextEncoder().encode('application/epub+zip'), store: true }];
    const rest = [...book.files.keys()].sort((a, b) => (b.startsWith('META-INF/') - a.startsWith('META-INF/')) || ((b === book.opfPath) - (a === book.opfPath)));
    for (const n of rest) files.push(Object.assign({ name: n }, book.files.get(n)));
    return Z.write(files);
  };
})();
