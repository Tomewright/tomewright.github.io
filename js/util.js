/* Shared helpers: text, titles, series, ISBNs, languages, paths. */
(function () {
  'use strict';
  const R = (window.Tomewright = window.Tomewright || {});
  const U = (R.util = {});

  /* ---------- text ---------- */
  U.esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  U.squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  U.norm = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/['’`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  U.htmlToText = function (html) {
    if (!html) return '';
    if (!/[<&]/.test(html)) return html.trim();
    // DOMParser documents are inert: nothing in them loads or runs.
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style').forEach((n) => n.remove());
    doc.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
    doc.querySelectorAll('p,div,li,h1,h2,h3,h4,blockquote').forEach((n) => n.append('\n\n'));
    return doc.body.textContent.replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  };

  /* ---------- series and titles ---------- */
  const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
    'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
  const NUM = '(\\d{1,4}(?:\\.\\d{1,2})?|' + WORDS.slice(1).join('|') + '|[IVX]{1,5}(?![a-z]))';
  const KEY = '(?:books?|bk\\.?|vol(?:ume)?s?\\.?|part|episode|no\\.?|tome|band|#)';

  U.toNumber = function (s) {
    if (s == null) return '';
    const t = String(s).trim().toLowerCase();
    if (/^\d+(\.\d+)?$/.test(t)) return String(parseFloat(t));
    const w = WORDS.indexOf(t);
    if (w > 0) return String(w);
    if (/^[ivx]+$/.test(t)) {
      const v = { i: 1, v: 5, x: 10 };
      let n = 0;
      for (let k = 0; k < t.length; k++) n += (v[t[k]] < (v[t[k + 1]] || 0) ? -1 : 1) * v[t[k]];
      return String(n);
    }
    return '';
  };

  const tidyName = (s) => U.squash(s).replace(/^[\s,:;\-–—(\[]+|[\s,:;\-–—(\[]+$/g, '').replace(/\s+series$/i, '');

  /* Reads "Series, Book 3", "(Series #3)", "Series 3: Subtitle" and friends.
     Returns {series, index, title, sure} or null. */
  U.parseSeries = function (raw) {
    const text = U.squash(raw);
    if (!text) return null;
    let m;
    // Title (Series, #3) / Title [Series Book 3]
    if ((m = text.match(new RegExp('^(.*?)\\s*[(\\[]([^()\\[\\]]*?)[,:]?\\s*' + KEY + '\\s*' + NUM + '[^()\\[\\]]*[)\\]]', 'i')))) {
      const title = tidyName(m[1]);
      const series = tidyName(m[2]) || title;
      if (series) return { series, index: U.toNumber(m[3]), title: title || series, sure: true };
    }
    // [Series 03] - Title
    if ((m = text.match(/^[(\[]([^()\[\]]+?)[\s,#]+(\d{1,3}(?:\.\d+)?)[)\]]\s*[-–—:]?\s*(.+)$/))) {
      return { series: tidyName(m[1]), index: U.toNumber(m[2]), title: tidyName(m[3]), sure: true };
    }
    // Series, Book 3: Title   /   Title: Series, Book 3
    if ((m = text.match(new RegExp('^(.+?)[\\s,:;\\-–—]+' + KEY + '\\s*' + NUM + '(?=$|[\\s,:;\\-–—)])(.*)$', 'i')))) {
      const before = m[1], after = tidyName(m[3]);
      const colon = before.lastIndexOf(': ');
      if (colon > 0 && !after) {
        const s = tidyName(before.slice(colon + 1).replace(/^(?:a|an|the)\s+.*?\b(?:novel|adventure)\b.*?(?:of|in)\s+/i, ''));
        return { series: s, index: U.toNumber(m[2]), title: tidyName(before.slice(0, colon)), sure: true };
      }
      return { series: tidyName(before), index: U.toNumber(m[2]), title: text, sure: true };
    }
    // Series 10: A LitRPG Adventure   /   Long Series Name 10
    if ((m = text.match(/^(.*?\p{L}[^\s:]*)\s+(\d{1,3}(?:\.\d{1,2})?)(\s*[:\-–—]\s+.+)?$/u))) {
      const n = parseFloat(m[2]), words = m[1].split(' ').length;
      if (n >= 0 && n <= 60 && (m[3] || words >= 2)) {
        return { series: tidyName(m[1]), index: U.toNumber(m[2]), title: text, sure: false };
      }
    }
    return null;
  };

  const FLUFF = /\s*[:\-–—(]\s*(?:an?|the)?\s*(?:[\w' -]+\s)?(?:novel|litrpg|progression fantasy|gamelit|cultivation|adventure|unabridged|light novel|memoir)\b.*$/i;

  /* The part of a title worth searching for. */
  U.searchTitle = function (raw) {
    let t = U.squash(raw).replace(/_/g, ' ').replace(/\.(epub|kepub)$/i, '');
    // "Series Book 3: Real Title" -> Real Title ; "Series Book 3: A LitRPG Adventure" -> Series 3
    const b = t.match(new RegExp('^(.+?)[\\s,]+' + KEY + '\\s*' + NUM + '\\s*[:\\-–—]\\s*(.+)$', 'i'));
    if (b) t = FLUFF.test(': ' + b[3]) ? tidyName(b[1]) + ' ' + U.toNumber(b[2]) : b[3];
    const s = U.parseSeries(t);
    if (s && s.title !== t) t = s.title;
    t = t.replace(/[(\[][^()\[\]]*[)\]]/g, ' ').replace(FLUFF, '');
    const c = t.search(/:\s|\s[-–—]\s/);
    if (c > 2) t = t.slice(0, c);
    return U.squash(t);
  };

  U.titleSort = function (title, lang) {
    const t = U.squash(title);
    const arts = { en: 'A|An|The', de: 'Der|Die|Das|Ein|Eine', fr: 'Le|La|Les|Un|Une', es: 'El|La|Los|Las|Un|Una', it: 'Il|Lo|La|I|Gli|Le|Un|Una', nl: 'De|Het|Een' };
    const a = arts[(lang || 'en').slice(0, 2)];
    const m = a && t.match(new RegExp('^(' + a + ')\\s+(.+)$', 'i'));
    return m ? m[2] + ', ' + m[1] : t;
  };

  U.authorSort = function (name) {
    const n = U.squash(name);
    if (!n || n.includes(',')) return n;
    const p = n.split(' ');
    if (p.length < 2) return n;
    let suffix = '';
    if (/^(jr|sr|ii|iii|iv|phd|md)\.?$/i.test(p[p.length - 1]) && p.length > 2) suffix = ' ' + p.pop();
    let i = p.length - 1;
    while (i > 1 && /^(de|del|della|der|den|di|da|du|la|le|van|von|ten|ter)$/i.test(p[i - 1])) i--;
    return p.slice(i).join(' ') + suffix + ', ' + p.slice(0, i).join(' ');
  };

  U.splitAuthors = (s) => String(s || '').split(/\s*[&;]\s*/).map(U.squash).filter(Boolean);

  /* Best guess at title, author, series and ISBN from a file name. */
  U.fromFilename = function (name) {
    let n = name.replace(/\.(kepub\.)?epub$/i, '').replace(/\.epub$/i, '');
    const out = { title: '', authors: [], series: '', index: '', isbn: '' };
    out.isbn = U.findIsbns(n)[0] || '';
    if (n.includes(' -- ')) { // Title -- Author -- Series, Place, Year -- Publisher -- ...
      const p = n.split(/\s+--\s+/);
      out.title = U.squash(p[0].replace(/_/g, ' '));
      if (p[1] && p[1].length < 80) out.authors = U.splitAuthors(p[1].replace(/_/g, ' ')).map((a) => a.replace(/^([^,]+),\s*(.+)$/, '$2 $1'));
    } else {
      if (!n.includes(' ')) n = n.replace(/[_+]/g, ' ').replace(/\.(?=\S)/g, ' ');
      n = U.squash(n.replace(/_/g, ' ').replace(/\((?:retail|epub|z-?lib[^)]*|v?\d+\.\d+|\d{4})\)|\[(?:retail|epub)\]/gi, ' ').replace(/\b97[89]\d{10}\b/, ' '));
      const p = n.split(/\s+[-–—]\s+/);
      const looksName = (s) => /^\p{Lu}[\p{L}.'’]*(?:\s+(?:\p{Lu}[\p{L}.'’]*|de|van|von|la|le)){1,3}(?:\s*&\s*.+)?$/u.test(s) && !/^(The|A|An|Of|He|She|In|On|My)\s/.test(s);
      if (p.length >= 2) {
        const first = p[0], last = p[p.length - 1];
        if (/^[^,]+,\s*[^,]+$/.test(first)) { out.authors = [first.replace(/^([^,]+),\s*(.+)$/, '$2 $1')]; out.title = p.slice(1).join(' - '); }
        else if (looksName(last) && !looksName(first)) { out.authors = U.splitAuthors(last); out.title = p.slice(0, -1).join(' - '); }
        else if (looksName(first)) { out.authors = U.splitAuthors(first); out.title = p.slice(1).join(' - '); }
        else { out.title = n; }
      } else {
        const by = n.match(/^(.+?)\s+by\s+(\p{Lu}.+)$/u);
        const par = n.match(/^(.+?)\s*\(([^()]+)\)$/);
        if (by) { out.title = by[1]; out.authors = U.splitAuthors(by[2]); }
        else if (par && looksName(par[2])) { out.title = par[1]; out.authors = U.splitAuthors(par[2]); }
        else out.title = n;
      }
    }
    const s = U.parseSeries(out.title);
    if (s) {
      out.series = s.series; out.index = s.index;
      if (s.sure && s.title) out.title = s.title;
    }
    return out;
  };

  /* ---------- ISBN / ASIN ---------- */
  U.isbn13 = function (raw) {
    const s = String(raw || '').replace(/^urn:isbn:/i, '').replace(/[^0-9Xx]/g, '').toUpperCase();
    if (/^97[89]\d{10}$/.test(s)) {
      let t = 0;
      for (let i = 0; i < 13; i++) t += +s[i] * (i % 2 ? 3 : 1);
      return t % 10 === 0 ? s : '';
    }
    if (/^\d{9}[\dX]$/.test(s)) {
      let t = 0;
      for (let i = 0; i < 10; i++) t += (s[i] === 'X' ? 10 : +s[i]) * (10 - i);
      if (t % 11) return '';
      const b = '978' + s.slice(0, 9);
      let c = 0;
      for (let i = 0; i < 12; i++) c += +b[i] * (i % 2 ? 3 : 1);
      return b + ((10 - (c % 10)) % 10);
    }
    return '';
  };
  U.isbn10 = function (raw) {
    const s = U.isbn13(raw);
    if (!s.startsWith('978')) return '';
    const b = s.slice(3, 12);
    let t = 0;
    for (let i = 0; i < 9; i++) t += +b[i] * (10 - i);
    const c = (11 - (t % 11)) % 11;
    return b + (c === 10 ? 'X' : c);
  };
  U.findIsbns = function (text) {
    const hits = [];
    const re = /(?:97[89][-\s\u2010-\u2013]?(?:\d[-\s\u2010-\u2013]?){9}\d)/g;
    let m;
    while ((m = re.exec(text))) {
      const v = U.isbn13(m[0]);
      if (!v) continue;
      const near = text.slice(Math.max(0, m.index - 45), m.index + m[0].length + 45);
      const score = (/e-?book|epub|electronic|digital|kindle/i.test(near) ? 2 : 0) + (/isbn/i.test(near) ? 1 : 0);
      if (!hits.some((h) => h.v === v)) hits.push({ v, score });
    }
    return hits.sort((a, b) => b.score - a.score).map((h) => h.v);
  };
  U.asin = (s) => (String(s || '').toUpperCase().match(/\bB0[A-Z0-9]{8}\b/) || [''])[0];

  /* ---------- languages and dates ---------- */
  const L3 = { eng: 'en', ger: 'de', deu: 'de', fre: 'fr', fra: 'fr', spa: 'es', ita: 'it', por: 'pt', dut: 'nl', nld: 'nl', jpn: 'ja', chi: 'zh', zho: 'zh', kor: 'ko', rus: 'ru', pol: 'pl', swe: 'sv', dan: 'da', nor: 'no', nob: 'nb', nno: 'nn', glg: 'gl', baq: 'eu', eus: 'eu', yid: 'yi', ltz: 'lb', roh: 'rm', fin: 'fi', tur: 'tr', cze: 'cs', ces: 'cs', hun: 'hu', gre: 'el', ell: 'el', heb: 'he', ara: 'ar', ukr: 'uk', rum: 'ro', ron: 'ro', cat: 'ca', lat: 'la', vie: 'vi', ind: 'id', tha: 'th', hin: 'hi', bul: 'bg', hrv: 'hr', srp: 'sr', slo: 'sk', slk: 'sk', slv: 'sl', ice: 'is', isl: 'is', gle: 'ga', wel: 'cy', cym: 'cy' };
  let names = null;
  U.lang = function (raw) {
    const s = U.squash(raw).toLowerCase().replace(/_/g, '-');
    if (!s || s === 'und' || s === 'unknown') return '';
    if (L3[s]) return L3[s];
    if (/^[a-z]{2}(-[a-z0-9]{2,8})*$/.test(s)) return s.replace(/-([a-z]{2})$/, (m, c) => '-' + c.toUpperCase());
    if (!names) {
      names = {};
      const codes = [...new Set(Object.values(L3))];
      for (const ui of ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'ja']) {
        try { const d = new Intl.DisplayNames([ui], { type: 'language' }); codes.forEach((c) => { names[d.of(c).toLowerCase()] = c; }); } catch (e) { /* old browser */ }
      }
    }
    if (names[s]) return names[s];
    const head = s.split(/[\s(,]/)[0];
    return names[head] || (/^[a-z]{3}(-[a-z0-9]+)*$/.test(s) ? s : '');
  };
  U.langName = function (code) {
    try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code); } catch (e) { return code; }
  };
  const STOP = { en: 'the and was that with his her you for', de: 'der die und das nicht ich sie war mit', fr: 'le les des une est dans que pas elle', es: 'el los que una por con las del pero', it: 'il che non una per della con gli era', nl: 'het een van niet dat zijn voor maar ook', pt: 'que não uma com para ele ela mas dos', sv: 'och det att som inte han hon var med' };
  U.guessLang = function (text) {
    const t = text.slice(0, 30000);
    if (/[\u3040-\u30ff]/.test(t)) return 'ja';
    if (/[\uac00-\ud7af]/.test(t)) return 'ko';
    if ((t.match(/[\u4e00-\u9fff]/g) || []).length > 50) return 'zh';
    if ((t.match(/[\u0400-\u04ff]/g) || []).length > 100) return 'ru';
    const count = {};
    t.toLowerCase().split(/[^\p{L}]+/u).forEach((w) => { count[w] = (count[w] || 0) + 1; });
    const s = Object.entries(STOP).map(([l, w]) => [l, w.split(' ').reduce((a, x) => a + (count[x] || 0), 0)]).sort((a, b) => b[1] - a[1]);
    return s[0][1] >= 8 && s[0][1] > s[1][1] * 1.3 ? s[0][0] : '';
  };

  const pad = (n) => String(n).padStart(2, '0');
  /* Any usual date to YYYY, YYYY-MM or YYYY-MM-DD. */
  U.date = function (raw) {
    const s = U.squash(raw);
    let m;
    if (!s || /^0?101-0?1-0?1/.test(s)) return '';
    if ((m = s.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?:T.*)?$/))) {
      if (+m[1] < 1000) return '';
      return m[1] + (m[2] && +m[2] >= 1 && +m[2] <= 12 ? '-' + pad(m[2]) + (m[3] && +m[3] >= 1 && +m[3] <= 31 ? '-' + pad(m[3]) : '') : '');
    }
    if (/^[A-Za-z]{3,9}\.?\s+\d{4}$/.test(s)) { const d = new Date('1 ' + s.replace('.', '')); if (!isNaN(d)) return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
    if (/[A-Za-z]{3}/.test(s) && /\d{1,2}\D.*\d{4}/.test(s)) { const d = new Date(s.replace(/(\d)(st|nd|rd|th)\b/, '$1')); if (!isNaN(d)) return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
    m = s.match(/\b(1[4-9]\d\d|20\d\d)\b/);
    return m ? m[1] : '';
  };

  /* ---------- paths ---------- */
  U.dir = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
  U.base = (p) => p.slice(p.lastIndexOf('/') + 1);
  U.ext = (p) => { const b = U.base(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i + 1).toLowerCase() : ''; };
  U.normPath = function (p) {
    const out = [];
    for (const s of p.replace(/\\/g, '/').split('/')) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); }
    return out.join('/');
  };
  U.unpct = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };
  U.resolve = (baseDir, href) => { const h = U.unpct(href.split('#')[0].split('?')[0]); return U.normPath(h.startsWith('/') ? h : baseDir + h); };
  U.relative = function (fromDir, to) {
    const a = fromDir.split('/').filter(Boolean), b = to.split('/');
    while (a.length && b.length > 1 && a[0] === b[0]) { a.shift(); b.shift(); }
    return '../'.repeat(a.length) + b.map((s) => encodeURIComponent(s).replace(/%(2C|3B|40|26|3D|2B|24|21|27|28|29)/g, (m) => decodeURIComponent(m))).join('/');
  };
  U.uuid = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
  U.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
})();
