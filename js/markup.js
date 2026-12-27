/* Turning broken XML and HTML into something every reader accepts. */
(function () {
  'use strict';
  const U = window.Tomewright.util;
  const M = (window.Tomewright.markup = {});
  const XHTML = 'http://www.w3.org/1999/xhtml', SVG = 'http://www.w3.org/2000/svg', MATH = 'http://www.w3.org/1998/Math/MathML';
  M.DOC2 = '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">';
  M.DOC3 = '<!DOCTYPE html>';
  M.DOCTYPE = /<!DOCTYPE[^>\[]*(?:\[[\s\S]*?\])?[^>]*>/i;

  M.parse = function (text, type) {
    const doc = new DOMParser().parseFromString(text, type || 'application/xml');
    return doc.getElementsByTagName('parsererror').length ? null : doc;
  };
  M.serialize = function (doc) {
    const s = new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*\?>\s*/, '');
    return '<?xml version="1.0" encoding="utf-8"?>\n' + s;
  };

  /* bytes -> {text, converted} */
  M.decode = function (u8) {
    let enc = '', skip = 0;
    if (u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) { enc = 'utf-8'; skip = 3; }
    else if (u8[0] === 0xff && u8[1] === 0xfe) enc = 'utf-16le';
    else if (u8[0] === 0xfe && u8[1] === 0xff) enc = 'utf-16be';
    const head = new TextDecoder('windows-1252').decode(u8.subarray(0, 1024));
    const said = ((head.match(/<\?xml[^>]*encoding=["']([\w-]+)["']/i) || head.match(/charset=["']?([\w-]+)/i) || [])[1] || '').toLowerCase();
    if (!enc) {
      try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(u8), converted: !!said && !/^(utf-?8|us-ascii|ascii)$/.test(said) }; } catch (e) { /* not UTF-8 */ }
      enc = said && !/^utf-?(8|16)/.test(said) ? said : '';
      if (!enc) { // mostly UTF-8 with a few bad bytes, or a legacy encoding?
        const loose = new TextDecoder('utf-8').decode(u8);
        const bad = (loose.match(/\ufffd/g) || []).length, wide = (loose.match(/[^\x00-\x7f\ufffd]/g) || []).length;
        if (wide > bad * 3) return { text: loose, converted: true };
        enc = 'windows-1252';
      }
    }
    let text;
    try { text = new TextDecoder(enc).decode(u8.subarray(skip)); } catch (e) { enc = 'windows-1252'; text = new TextDecoder(enc).decode(u8); }
    return { text, converted: enc !== 'utf-8' };
  };

  const entCache = {};
  function entity(name) {
    if (!(name in entCache)) {
      const t = new DOMParser().parseFromString('<p>&' + name + ';</p>', 'text/html').body.textContent;
      entCache[name] = t === '&' + name + ';' ? null : t;
    }
    return entCache[name];
  }
  M.fixEntities = (t) => t.replace(/&(#\d+;|#x[\da-f]+;|[a-z][\da-z]*;)?/gi, (all, body) => {
    if (!body) return '&amp;';
    if (body[0] === '#') {
      const c = /^#x/i.test(body) ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return c === 9 || c === 10 || c === 13 || (c >= 32 && c < 0xd800) || (c > 0xdfff && c < 0xfffe) || (c > 0xffff && c < 0x110000) ? all : '';
    }
    if (/^(amp|lt|gt|quot|apos);$/.test(body)) return all;
    const v = entity(body.slice(0, -1));
    return v === null ? '&amp;' + body : [...v].map((ch) => '&#' + ch.codePointAt(0) + ';').join('');
  });

  M.cleanText = (t) => t.replace(/^[\s\ufeff\u0000]+/, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');

  M.setDecl = function (t) {
    t = t.replace(/^\s*<\?xml[^>]*\?>\s*/i, '');
    t = t.replace(/(<meta\b[^>]*charset\s*=\s*["']?)([\w-]+)/i, '$1utf-8');
    return '<?xml version="1.0" encoding="utf-8"?>\n' + t;
  };

  /* ---------- HTML soup to XHTML ---------- */
  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const NAME = /^[A-Za-z_][\w.-]*$/;
  const escT = (s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function write(node, ns, out) {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) out.push(escT(n.data));
      else if (n.nodeType === 8) { if (!/--|-$/.test(n.data) && !/^\?/.test(n.data)) out.push('<!--' + n.data + '-->'); }
      else if (n.nodeType === 1) {
        const tag = n.localName;
        if (!NAME.test(tag)) { write(n, ns, out); continue; } // <o:p> and similar: keep the text only
        out.push('<' + tag);
        if (n.namespaceURI !== ns) out.push(' xmlns="' + n.namespaceURI + '"');
        const seen = new Set();
        for (const a of n.attributes) {
          let k = a.name;
          if (k === 'lang' && !n.hasAttribute('xml:lang')) k = 'xml:lang';
          if (/^xmlns/.test(k) || seen.has(k)) continue;
          if (k.includes(':') ? !/^(xml|epub|xlink):[A-Za-z_][\w.-]*$/.test(k) : !NAME.test(k)) continue;
          seen.add(k);
          out.push(' ' + k + '="' + escT(a.value).replace(/"/g, '&quot;') + '"');
        }
        if (VOID.has(tag) && n.namespaceURI === XHTML) { out.push('/>'); continue; }
        out.push('>');
        if ((tag === 'style' || tag === 'script') && /[<&]/.test(n.textContent)) out.push('/*<![CDATA[*/' + n.textContent.replace(/<!--|-->|\/\*<!\[CDATA\[\*\/|\/\*\]\]>\*\//g, '') + '/*]]>*/');
        else write(n, n.namespaceURI, out);
        out.push('</' + tag + '>');
      }
    }
  }
  M.fromSoup = function (text, v3) {
    const pre = text.replace(/<\?xml[^>]*\?>/gi, '')
      .replace(/<([a-z][\w:]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*\/>/gi, (all, tag, attrs) => (VOID.has(tag.toLowerCase()) ? all : '<' + tag + attrs + '></' + tag + '>'));
    const doc = new DOMParser().parseFromString(pre, 'text/html');
    if (!doc.body) return null;
    const out = [];
    write(doc.documentElement, XHTML, out);
    const body = out.join('');
    const lang = doc.documentElement.getAttribute('xml:lang') || doc.documentElement.getAttribute('lang');
    const ns = ' xmlns="' + XHTML + '"' + (body.includes(' epub:') ? ' xmlns:epub="http://www.idpf.org/2007/ops"' : '') + (body.includes(' xlink:') ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : '') + (lang ? ' xml:lang="' + escT(lang).replace(/"/g, '') + '"' : '');
    return '<?xml version="1.0" encoding="utf-8"?>\n' + (v3 ? M.DOC3 : M.DOC2) + '\n<html' + ns + '>' + body + '</html>\n';
  };

  /* Repair one page. -> {text, notes: Set, doc} ; text is null when nothing changed. */
  M.page = function (u8, v3, title, truncated) {
    const notes = new Set();
    const dec = M.decode(u8);
    const orig = dec.text;
    let t = orig;
    if (dec.converted) { notes.add('encoding'); t = M.setDecl(M.cleanText(t)); }
    if (/^[\s\ufeff]+</.test(t) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(t)) { t = M.cleanText(t); notes.add('stray'); }
    if (/^<\?xml[^>]*version=["']1\.1/i.test(t)) { t = M.setDecl(t); notes.add('stray'); }
    const dt = t.match(M.DOCTYPE);
    if (dt) {
      const is5 = /^<!DOCTYPE\s+html\s*(SYSTEM\s+["']about:legacy-compat["']\s*)?>$/i.test(dt[0]);
      const wrong = v3 ? !is5 : is5 || !/XHTML/i.test(dt[0]);
      if (wrong) { t = M.fixEntities(t.replace(M.DOCTYPE, v3 ? M.DOC3 : M.DOC2)); notes.add('doctype'); }
    }
    if (!/<html\b[^>]*\sxmlns\s*=/i.test(t) && /<html\b/i.test(t)) { t = t.replace(/<html\b/i, '<html xmlns="' + XHTML + '"'); notes.add('namespace'); }

    let doc = truncated ? null : M.parse(t, 'application/xhtml+xml');
    if (!doc && !truncated) {
      let light = M.fixEntities(t);
      if (/\sepub:/.test(light) && !/xmlns:epub/.test(light)) light = light.replace(/<html\b/i, '<html xmlns:epub="http://www.idpf.org/2007/ops"');
      if (/\sxlink:/.test(light) && !/xmlns:xlink/.test(light)) light = light.replace(/<html\b/i, '<html xmlns:xlink="http://www.w3.org/1999/xlink"');
      doc = M.parse(light, 'application/xhtml+xml');
      if (doc) { t = light; notes.add('entities'); }
    }
    const usable = (d) => d && d.documentElement.localName === 'html' && d.getElementsByTagNameNS(XHTML, 'body').length === 1;
    if (!usable(doc) && !(doc && doc.getElementsByTagNameNS(XHTML, 'frameset').length)) {
      const soup = M.fromSoup(M.cleanText(t), v3);
      const d2 = soup && M.parse(soup, 'application/xhtml+xml');
      if (d2) { t = soup; doc = d2; notes.add('rebuilt'); } else notes.add('hopeless');
    }
    if (doc) {
      const ti = doc.getElementsByTagNameNS(XHTML, 'title')[0];
      if (!ti || !ti.textContent.trim()) {
        const h = doc.querySelector('h1,h2,h3');
        const name = U.esc(U.squash(h && h.textContent).slice(0, 120) || title || 'Untitled');
        const tag = '<title>' + name + '</title>';
        const before = t;
        if (ti) t = t.replace(/<title\b[^>]*?(\/>|>[\s\S]*?<\/title\s*>)/, tag);
        else if (/<head\b[^>]*\/>/.test(t)) t = t.replace(/<head\b[^>]*\/>/, '<head>' + tag + '</head>');
        else if (/<head\b/.test(t)) t = t.replace(/<head\b[^>]*>/, (m) => m + tag);
        else t = t.replace(/<body\b/, '<head>' + tag + '</head><body');
        if (t !== before) notes.add('title');
      }
    }
    return { text: t === orig ? null : t, now: t, doc, notes };
  };

  /* ---------- damaged OPF / NCX ---------- */
  M.xml = function (text) {
    let t = M.cleanText(text);
    const lt = t.indexOf('<');
    if (lt > 0) t = t.slice(lt);
    // Browsers accept these, but stricter readers such as Kavita (.NET) reject the whole book.
    const head = t.match(/^<\?xml[^>]*\?>/i);
    if (head && !/^<\?xml\s+version\s*=\s*["']1\.0["']/.test(head[0])) t = M.setDecl(t);
    if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(t.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ''))) t = M.fixEntities(t);
    let doc = M.parse(t);
    if (doc) return { doc, fixed: t !== text.replace(/^\ufeff/, '') };
    t = M.fixEntities(t.replace(/^<\?xml[^>]*\?>\s*/i, '').replace(M.DOCTYPE, ''));
    const decl = { opf: 'http://www.idpf.org/2007/opf', dc: 'http://purl.org/dc/elements/1.1/', xsi: 'http://www.w3.org/2001/XMLSchema-instance', dcterms: 'http://purl.org/dc/terms/', ncx: 'http://www.daisy.org/z3986/2005/ncx/', calibre: 'http://calibre.kovidgoyal.net/2009/metadata' };
    let add = '';
    for (const p in decl) if (new RegExp('[<\\s/]' + p + ':').test(t) && !t.includes('xmlns:' + p)) add += ' xmlns:' + p + '="' + decl[p] + '"';
    t = t.replace(/^((?:\s*<!--[\s\S]*?-->)*\s*<[\w:]+)/, '$1' + add);
    doc = M.parse(t);
    return doc ? { doc, fixed: true } : { doc: null, text: t };
  };
})();
