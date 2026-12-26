/* The "Send to Tomewright" bookmark. clip() runs on the shop page the person has
   open, reads the book details shown there, and offers a button that hands them
   to this app. It must be self-contained. */
(function () {
  'use strict';
  const R = window.Tomewright, U = R.util;
  function clip(app) {
    var d = document, sq = function (s) { return (s || '').replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim(); };
    var t = function () { for (var i = 0; i < arguments.length; i++) { var e = d.querySelector(arguments[i]); if (e && sq(e.textContent)) return sq(e.textContent); } return ''; };
    var rows = {}, o = { host: location.hostname, url: location.href.split('?')[0].slice(0, 300) };
    var all = function (s) { return [].slice.call(d.querySelectorAll(s)); };
    all('#detailBullets_feature_div li, #detailBulletsWrapper_feature_div li').forEach(function (li) { var x = sq(li.textContent).split(/\s*[:：]\s*/); if (x.length > 1) rows[x[0].toLowerCase()] = x.slice(1).join(': '); });
    all('#productDetailsTable li, #productDetails_techSpec_section_1 tr, #productDetails_detailBullets_sections1 tr').forEach(function (r) { var x = sq(r.textContent).split(/\s*[:：]\s*|(?<=\S)\s{2,}/); if (x.length > 1) rows[x[0].toLowerCase()] = x.slice(1).join(': '); });
    var row = function (re) { for (var k in rows) if (re.test(k)) return rows[k]; return ''; };
    var card = function (n) { return t('#rpi-attribute-book_details-' + n + ' .rpi-attribute-value'); };
    var ld = null;
    all('script[type="application/ld+json"]').forEach(function (s) { try { [].concat(JSON.parse(s.textContent)).forEach(function (j) { [].concat(j['@graph'] || j).forEach(function (g) { if (/Book|Product/.test([].concat(g['@type']).join())) ld = ld && /Book/.test(ld['@type']) ? ld : g; }); }); } catch (e) { } });
    ld = ld || {};
    var og = function (p) { var m = d.querySelector('meta[property="' + p + '"],meta[name="' + p + '"]'); return m ? sq(m.content) : ''; };
    var names = function (v) { return [].concat(v || []).map(function (a) { return sq(typeof a === 'string' ? a : a.name); }).filter(Boolean); };
    o.title = t('#productTitle', '#ebooksProductTitle', '[data-testid="bookTitle"]') || sq(ld.name) || og('og:title');
    var by = { authors: [], translators: [], illustrators: [], editors: [] };
    all('#bylineInfo .author, #bylineInfo_feature_div .author').forEach(function (a) {
      var l = a.querySelector('a.contributorNameID, a.a-link-normal, a'), role = sq((a.querySelector('.contribution') || {}).textContent), n = sq(l && l.textContent);
      if (!n) return;
      if (/translat|übersetz|traduc|tradutt|vertal|翻訳/i.test(role)) by.translators.push(n); else if (/illustr|イラスト/i.test(role)) by.illustrators.push(n); else if (/editor|herausg|curat/i.test(role)) by.editors.push(n); else if (!/narrat|sprecher|lecteur/i.test(role)) by.authors.push(n);
    });
    if (!by.authors.length) by.authors = all('[data-testid="name"]').slice(0, 1).map(function (e) { return sq(e.textContent); });
    if (!by.authors.length) by.authors = names(ld.author);
    for (var k in by) o[k] = by[k].filter(function (x, i, a) { return a.indexOf(x) === i; }).slice(0, 6).join(' & ');
    o.series = t('#seriesBulletWidget_feature_div', '#rpi-attribute-book_details-series', '[data-testid="bookTitle"] ~ h3', 'h3.Text__italic');
    var desc = d.querySelector('#bookDescription_feature_div .a-expander-content, #bookDescription_feature_div noscript, #bookDescription_feature_div, #productDescription, [data-testid="description"] .Formatted, [data-testid="description"]');
    o.description = desc ? desc.innerHTML.slice(0, 12000) : sq(ld.description) || og('og:description');
    var bulk = Object.keys(rows).map(function (x) { return x + ' ' + rows[x]; }).join(' ; ');
    o.isbn = row(/isbn.?13/) || card('isbn13') || sq(ld.isbn || (ld.workExample && ld.workExample.isbn)) || (bulk.match(/97[89][-\d]{10,14}/) || [''])[0] || row(/isbn/);
    o.asin = row(/^asin/) || (location.pathname.match(/\/(?:dp|gp\/product|d)\/([A-Z0-9]{10})/) || [])[1] || '';
    o.publisher = (card('publisher') || row(/publisher|verlag|herausgeber|éditeur|editeur|editore|editorial|editora|uitgever|出版社/) || sq((ld.publisher && ld.publisher.name) || ''));
    o.date = card('publication_date') || row(/publication date|erscheinungs|date de publication|fecha de pub|data di pub|publicatiedatum|発売日/) || t('[data-testid="publicationInfo"]') || sq(ld.datePublished);
    o.language = card('language') || row(/^language|^sprache|^langue|^idioma|^lingua|^taal|^言語/) || sq(ld.inLanguage && (ld.inLanguage.name || ld.inLanguage));
    o.pages = card('ebook_pages') || card('fiona_pages') || row(/print length|paperback|hardcover|seitenzahl|nombre de pages|longitud|lunghezza|pages/) || sq(ld.numberOfPages) || t('[data-testid="pagesFormat"]');
    o.rating = t('#acrPopover .a-icon-alt', '#averageCustomerReviews .a-icon-alt', '.RatingStatistics__rating') || sq(ld.aggregateRating && ld.aggregateRating.ratingValue);
    o.tags = all('#wayfinding-breadcrumbs_feature_div li a, .BookPageMetadataSection__genreButton a, [data-testid="genresList"] a').map(function (a) { return sq(a.textContent); }).concat((row(/best sellers rank|bestseller-rang|classement/) .match(/ in ([^(#]+)/g) || []).map(function (x) { return x.slice(4); })).slice(0, 15);
    var img = d.querySelector('#landingImage, #imgBlkFront, #ebooksImgBlkFront, .BookCover__image img'), big = '';
    if (img) { big = img.getAttribute('data-old-hires') || ''; if (!big) try { var j = JSON.parse(img.getAttribute('data-a-dynamic-image')), best = 0; for (var u in j) if (j[u][0] * j[u][1] > best) { best = j[u][0] * j[u][1]; big = u; } } catch (e) { } big = big || img.src; }
    o.cover = big || [].concat(ld.image || [])[0] || og('og:image');
    if (!o.title) { alert('No book found on this page. Open the page of one book, then press the bookmark again.'); return; }
    var link = app + '#clip=' + encodeURIComponent(JSON.stringify(o));
    var old = d.getElementById('tomewright-clip'); if (old) old.remove();
    var b = d.createElement('div'); b.id = 'tomewright-clip';
    b.style.cssText = 'position:fixed;z-index:2147483647;top:16px;right:16px;width:300px;padding:16px;background:#fff;color:#14262b;border:2px solid #0d5463;border-radius:4px;font:15px/1.4 sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.35)';
    var p = d.createElement('div'); p.textContent = o.title + (o.authors ? ', by ' + o.authors : ''); p.style.cssText = 'margin-bottom:12px;color:#14262b';
    var a = d.createElement('a'); a.textContent = 'Send to Tomewright'; a.href = link; a.target = '_blank'; a.rel = 'noopener'; a.style.cssText = 'display:inline-block;background:#0d5463;color:#fff;padding:8px 14px;border-radius:3px;text-decoration:none;font-weight:600'; a.onclick = function () { setTimeout(function () { b.remove(); }, 200); };
    var c = d.createElement('button'); c.textContent = 'Close'; c.style.cssText = 'margin-left:10px;background:none;border:0;color:#0d5463;font:inherit;cursor:pointer'; c.onclick = function () { b.remove(); };
    b.appendChild(p); b.appendChild(a); b.appendChild(c); d.body.appendChild(b);
  }
  R.clip = clip;
  R.bookmarklet = () => 'javascript:' + encodeURIComponent('(' + clip.toString().replace(/\n\s*/g, '\n') + ')(' + JSON.stringify(location.href.split(/[?#]/)[0]) + ')');

  /* Everything arriving from outside is treated as untrusted text. */
  R.readClip = function (raw) {
    let o;
    try { o = JSON.parse(raw); } catch (e) { return null; }
    if (!o || typeof o.title !== 'string' || !o.title) return null;
    const s = (k, n) => U.squash(typeof o[k] === 'string' ? o[k] : typeof o[k] === 'number' ? String(o[k]) : '').slice(0, n || 300);
    const amazon = /(^|\.)amazon\.[a-z.]+$/.test(s('host')), gr = /(^|\.)goodreads\.com$/.test(s('host'));
    const name = amazon ? 'Amazon' : gr ? 'Goodreads' : s('host', 60) || 'web page';
    // "Book 10 of 13: He Who Fights with Monsters" / "The Expanse #1"
    let series = '', index = '';
    const sr = s('series').replace(/^(?:part of|series|reihe|teil von)\s*[:：]?\s*/i, '');
    let m = sr.match(/(\d+(?:\.\d+)?)[^\d:：]*(?:\d+)?[^:：]*[:：]\s*(.+)$/);
    if (m) { index = U.toNumber(m[1]); series = U.squash(m[2]); }
    else if ((m = sr.match(/^(.+?)\s*[,(]?\s*#?(\d+(?:\.\d+)?)?\)?$/))) { series = U.squash(m[1]); index = U.toNumber(m[2]); }
    const pub = s('publisher'), num = (s('rating', 40).replace(',', '.').match(/\d(?:\.\d+)?/) || [''])[0];
    const c = R.sources.make(name, {
      title: s('title'), authors: s('authors'), translators: s('translators'), illustrators: s('illustrators'), editors: s('editors'), series: series.replace(/\s*\(\d+ books?\)$/i, ''), index,
      publisher: U.squash(pub.replace(/\s*[;(].*$/, '')), date: U.date(s('date').replace(/^(first published|published)\s+/i, '')) || U.date((pub.match(/\(([^)]*\d{4}[^)]*)\)/) || [])[1]), language: U.lang(s('language')),
      isbn: U.isbn13(s('isbn')), asin: U.asin(s('asin')), rating: num && +num <= 5 ? num : '', pages: (s('pages').match(/(\d{2,5})/) || [''])[0],
      description: U.htmlToText(typeof o.description === 'string' ? o.description.slice(0, 12000) : '').replace(/\n*(Read more|Show more|Read less|Mehr lesen)\s*$/i, ''),
      tags: R.sources.tags((Array.isArray(o.tags) ? o.tags : []).filter((x) => typeof x === 'string' && !/^(kindle|kindle store|kindle ebooks|books|see top|audible)/i.test(x))).slice(0, 10),
      covers: [], url: /^https:\/\//.test(o.url) ? String(o.url).slice(0, 400) : '',
    });
    const gid = gr && String(o.url).match(/\/show\/(\d+)/); if (gid) c.ids = 'goodreads:' + gid[1];
    if (/^https:\/\//.test(o.cover)) { const u = String(o.cover).slice(0, 500); c.covers.unshift(u); if (/amazon\.com\/images\//.test(u)) c.covers.unshift(u.replace(/\._[^/]*_\.(jpe?g|png)$/, '.$1')); }
    c.score = 1; c.clipped = true;
    return c;
  };
})();
