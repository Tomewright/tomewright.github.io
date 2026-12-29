/* More free book databases. None needs a key, and each one lets a web page ask it directly.
   A source with when() is only asked about books it is likely to hold, so that
   titles are not sent further than they need to be. */
(function () {
  'use strict';
  const R = window.Tomewright, U = R.util, S = R.sources;
  const { pace, get } = S;
  const q = encodeURIComponent;
  const list = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
  // "Title (Series Novel 1)" -> "Title"; a bare "[Roman]" is a label, not a subtitle
  const bare = (s) => tidy(s).replace(/\s*\([^()]*\d+\)\s*$/, '');
  const uniq = (a) => [...new Set(a.filter(Boolean))];
  const words = (s, n) => U.norm(s).split(' ').filter(Boolean).slice(0, n || 8).join(' ');
  const surname = (a) => words(a, 12).split(' ').pop();
  // "Pratchett, Terry, 1948-2015" -> "Terry Pratchett"
  const person = (s) => U.squash(s).replace(/\s*\(\d{3,4}[^)]*\)/g, '').replace(/,?\s*\d{3,4}\??\s*-\s*(\d{3,4}\??)?\.?\s*$/, '').replace(/[,/]\s*$/, '').replace(/^([^,]+),\s*([^,]+)$/, '$2 $1');
  const people = (a) => uniq(a.map(person)).slice(0, 5).join(' & ');
  const tidy = (s) => U.squash(s).replace(/[\u0098\u009c]|<<|>>/g, '').replace(/\s*[/:;=,]\s*$/, '').trim();
  // Catalogues mix the codes for Norwegian; follow the one the book uses.
  const lang = (code, qy) => { const l = U.lang(code), b = String(qy.language || '').slice(0, 2); return /^(no|nb|nn)$/.test(l) && /^(no|nb|nn)$/.test(b) ? qy.language : l; };

  /* ---------- which books to ask about ---------- */
  const PREFIX = [[/^9784/, 'ja'], [/^9782|^97910/, 'fr'], [/^9783/, 'de'], [/^97884/, 'es'], [/^978(65|85)/, 'pt'], [/^97882/, 'no'], [/^97891/, 'sv'], [/^97895[12]/, 'fi'], [/^978965/, 'he']];
  S.languagesOf = function (qy) {
    const out = new Set(), t = qy.fullTitle || qy.title || '';
    const own = U.lang(qy.language).slice(0, 2); if (own) out.add(/^(nb|nn)$/.test(own) ? 'no' : own);
    const p = PREFIX.find(([re]) => re.test(qy.isbn || '')); if (p) out.add(p[1]);
    if (/[\u3040-\u30ff]/.test(t)) out.add('ja');
    if (/[\u0590-\u05ff]/.test(t)) out.add('he');
    return out;
  };
  const inLangs = (...codes) => (qy) => { const l = S.languagesOf(qy); return codes.some((c) => l.has(c)); };
  const MANGA = /\b(manga|manhwa|manhua|light novels?|ranobe|yen (?:press|on)|viz media|j-novel|seven seas|kodansha|tokyopop|shueisha|square enix|kadokawa)\b|\bvol(?:ume|\.)?\s*\d/i;
  S.looksLikeManga = (qy) => MANGA.test([qy.fullTitle, qy.title, qy.publisher, qy.tags].join(' ')) || S.languagesOf(qy).has('ja');

  /* Libraries record publishers' own ranges ("Penguin Classics 12") in the series field,
     so it is kept apart and used only when no other source knows the series. */
  function shelf(name, num) {
    const n = tidy(name), v = U.squash(num), d = v.match(/\d+(?:\.\d+)?/), i = U.toNumber(d ? d[0] : v);
    if (!n || !i || +i > 60 || /\b(classics?|library|biblioth\w*|collection|colecci[oó]n|pocket|poche|folio|paperbacks?|roman[esz]*|livre|edition|b[oø]ker)\b|文庫|新書/i.test(n)) return null;
    return { series: n, index: i };
  }

  /* ---------- Wikidata ---------- */
  const WD = 'https://www.wikidata.org/w/api.php?format=json&origin=*&';
  const labels = async (ids, l) => {
    const out = {}; ids = uniq(ids).slice(0, 50); if (!ids.length) return out;
    await pace('wikidata', 250);
    const d = await get(WD + 'action=wbgetentities&props=labels&ids=' + ids.join('%7C') + '&languages=' + uniq([l, 'en', 'mul']).join('%7C'));
    for (const [id, e] of Object.entries((d && d.entities) || {})) { const x = e.labels || {}; const v = x[l] || x.en || x.mul; if (v) out[id] = v.value; }
    return out;
  };
  const NOTBOOK = new Set(['Q13442814', 'Q5633421', 'Q11424', 'Q7889', 'Q5398426', 'Q482994', 'Q7366', 'Q3331189']);
  const wikidata = {
    id: 'wikidata', name: 'Wikidata', group: 'Every book', penalty: 0.03,
    async find(qy) {
      if (!qy.title) return [];
      const l = U.lang(qy.language).slice(0, 2) || 'en';
      await pace('wikidata', 250);
      const hits = await get(WD + 'action=query&list=search&srlimit=6&srsearch=' + q(words(qy.title, 10) + ' haswbstatement:P50'));
      const ids = ((hits && hits.query && hits.query.search) || []).map((h) => h.title).filter((t) => /^Q\d+$/.test(t));
      if (!ids.length) return [];
      await pace('wikidata', 250);
      const got = await get(WD + 'action=wbgetentities&props=claims%7Clabels&ids=' + ids.join('%7C') + '&languages=' + uniq([l, 'en', 'mul']).join('%7C'));
      const value = (st) => st && st.mainsnak && st.mainsnak.datavalue && st.mainsnak.datavalue.value;
      const claims = (e, p) => ((e.claims || {})[p] || []).filter((st) => st.rank !== 'deprecated' && value(st));
      const refs = (e, p) => claims(e, p).map((st) => value(st).id).filter(Boolean);
      const works = ids.map((id) => ((got && got.entities) || {})[id]).filter((e) => e && e.claims && !refs(e, 'P31').some((t) => NOTBOOK.has(t)));
      const series = (e) => claims(e, 'P179').map((st) => { const n = ((st.qualifiers || {}).P1545 || [])[0]; return { id: value(st).id, index: U.toNumber(n && n.datavalue && n.datavalue.value) }; }).sort((a, b) => !!b.index - !!a.index)[0];
      const name = await labels(works.flatMap((e) => [...refs(e, 'P50'), ...refs(e, 'P136').slice(0, 5), (series(e) || {}).id]), l);
      return works.flatMap((e) => {
        const se = series(e), when = value(claims(e, 'P577')[0]);
        const base = {
          authors: refs(e, 'P50').map((i) => name[i]).filter(Boolean).slice(0, 5).join(' & '), series: (se && name[se.id]) || '', index: (se && name[se.id] && se.index) || '',
          // Without an edition this is the year the work first appeared.
          date: when && +when.precision >= 9 ? String(when.time).slice(1, 5) : '', tags: S.tags(refs(e, 'P136').slice(0, 5).map((i) => name[i]).filter(Boolean)),
          ids: 'wikidata:' + e.id, url: 'https://www.wikidata.org/wiki/' + e.id,
        };
        const x = e.labels || {}, own = claims(e, 'P1476').map((st) => value(st).text);
        const title = uniq([x[l] && x[l].value, x.en && x.en.value, x.mul && x.mul.value, ...own]).sort((a, b) => S.alike(b, qy.title) - S.alike(a, qy.title))[0];
        return title && base.authors ? [S.make('Wikidata', Object.assign(base, { title }))] : [];
      });
    },
  };

  /* ---------- Inventaire ---------- */
  const INV = 'https://inventaire.io/api/';
  const entities = async (uris, attrs, l) => { uris = uniq(uris).slice(0, 40); if (!uris.length) return {}; await pace('inventaire', 400); const d = await get(INV + 'entities/by-uris?uris=' + uris.map(q).join('%7C') + '&attributes=' + attrs + '&lang=' + l); const out = Object.assign({}, d && d.entities); for (const [a, b] of Object.entries((d && d.redirects) || {})) if (out[b]) out[a] = out[b]; return out; };
  const inventaire = {
    id: 'inventaire', name: 'Inventaire', group: 'Every book', penalty: 0.02,
    async find(qy) {
      const l = U.lang(qy.language).slice(0, 2) || 'en', c = (e, p) => list(((e && e.claims) || {})['wdt:' + p]);
      let editions = [], works = {};
      if (qy.isbn) {
        const e = (await entities(['isbn:' + qy.isbn], 'info%7Clabels%7Cclaims%7Cimage', l))['isbn:' + qy.isbn];
        if (e && c(e, 'P1476').length) editions = [e];
      }
      if (editions.length) works = await entities(c(editions[0], 'P629'), 'info%7Clabels%7Cclaims', l);
      else if (qy.title) {
        await pace('inventaire', 400);
        const r = await get(INV + 'search?types=work&limit=5&lang=' + l + '&search=' + q(U.squash(words(qy.title) + ' ' + words(qy.author || ''))));
        works = await entities(((r && r.results) || []).map((x) => x.uri), 'info%7Clabels%7Cclaims', l);
      }
      const all = [...new Set(Object.values(works))];
      const near = await entities([...all.flatMap((w) => [...c(w, 'P50'), ...c(w, 'P179').slice(0, 1), ...c(w, 'P136').slice(0, 4)]), ...editions.flatMap((e) => [...c(e, 'P123'), ...c(e, 'P407')])], 'labels', l);
      const label = (u) => { const x = (near[u] && near[u].labels) || {}; return x[l] || x.en || x.fromclaims || Object.values(x)[0] || ''; };
      const about = (w) => ({ authors: c(w, 'P50').map(label).filter(Boolean).slice(0, 5).join(' & '), series: c(w, 'P179').length ? label(c(w, 'P179')[0]) : '', index: U.toNumber(c(w, 'P1545')[0]), tags: S.tags(c(w, 'P136').slice(0, 4).map(label).filter(Boolean)) });
      if (editions.length) {
        const e = editions[0], w = all[0] || {}, img = e.image && e.image.url;
        return [S.make('Inventaire', Object.assign(about(w), { title: c(e, 'P1476')[0], subtitle: c(e, 'P1680')[0] || '', isbn: qy.isbn, publisher: c(e, 'P123').map(label)[0] || '', language: c(e, 'P407').length ? lang(label(c(e, 'P407')[0]), qy) : '', date: U.date(c(e, 'P577')[0]), pages: String(c(e, 'P1104')[0] || ''), url: 'https://inventaire.io/entity/isbn:' + qy.isbn, thumb: /^\/img\//.test(img || '') ? 'https://inventaire.io' + img : '' }))];
      }
      return all.map((w) => { const x = w.labels || {}, title = uniq([x[l], x.en, x.fromclaims, ...c(w, 'P1476')]).sort((a, b) => S.alike(b, qy.title) - S.alike(a, qy.title))[0], a = about(w); return title && a.authors ? S.make('Inventaire', Object.assign(a, { title, date: U.date(String(c(w, 'P577')[0] || '').slice(0, 4)), url: 'https://inventaire.io/entity/' + w.uri })) : null; }).filter(Boolean);
    },
  };

  /* ---------- Wikipedia ---------- */
  const WIKIS = new Set(['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'sv', 'no', 'da', 'fi', 'pl', 'cs', 'hu', 'ru', 'uk', 'ja', 'zh', 'ko', 'he', 'tr', 'ca', 'el', 'ro']);
  const wikipedia = {
    id: 'wikipedia', name: 'Wikipedia', group: 'Every book', penalty: 0.03,
    async find(qy) {
      if (!qy.title) return [];
      const own = U.lang(qy.language).slice(0, 2).replace(/^n[bn]$/, 'no'), w = WIKIS.has(own) ? own : 'en', who = surname(qy.author || '');
      await pace('wikipedia', 250);
      const d = await get('https://' + w + '.wikipedia.org/w/api.php?format=json&origin=*&action=query&generator=search&gsrlimit=4&prop=extracts%7Cdescription%7Cpageprops&exintro=1&explaintext=1&exlimit=max&gsrsearch=' + q(U.squash(words(qy.title, 10) + ' ' + who)));
      return Object.values((d && d.query && d.query.pages) || {}).sort((a, b) => a.index - b.index).map((p) => {
        const text = U.squash(p.extract), about = U.squash(p.description);
        const page = 'https://' + w + '.wikipedia.org/wiki/' + q(p.title.replace(/ /g, '_'));
        if (!text || /\b(film|movie|television|tv series|album|song|video game|band|disambiguation)\b/i.test(about) || (p.pageprops && 'disambiguation' in p.pageprops)) return null;
        // The article must name the author, or be plainly about a book when there is none to check.
        const named = who && (' ' + U.norm(text) + ' ').includes(' ' + who + ' ') || (who && /[^\u0000-\u024f]/.test(who) && U.norm(text).includes(who));
        if (who ? !named : !/\b(novel|book|memoir|novella|collection)\b/i.test(about)) return null;
        if (who && U.norm(p.title) === U.norm(qy.author)) return null;
        return S.make('Wikipedia', { title: U.squash(p.title.replace(/\s*[(（][^)）]*[)）]\s*$/, '')), authors: qy.author || '', description: U.htmlToText(p.extract.replace(/&/g, '&amp;').replace(/</g, '&lt;')) + '\n\nFrom Wikipedia, CC BY-SA 4.0: ' + page, lastResort: true, ids: p.pageprops && p.pageprops.wikibase_item ? 'wikidata:' + p.pageprops.wikibase_item : '', url: page });
      }).filter(Boolean);
    },
  };

  /* ---------- Finna: Finnish libraries, archives and museums ---------- */
  const finna = {
    id: 'finna', name: 'Finna (Finland)', group: 'By language', penalty: 0.015, when: inLangs('fi'),
    async find(qy) {
      const f = ['id', 'title', 'shortTitle', 'subTitle', 'nonPresenterAuthors', 'series', 'isbns', 'publishers', 'year', 'languages', 'subjects', 'summary', 'physicalDescriptions'].map((x) => '&field[]=' + x).join('');
      const ask = async (look) => { await pace('finna', 300); return ((await get('https://api.finna.fi/v1/search?limit=8&filter[]=' + q('format:"0/Book/"') + f + '&lookfor=' + q(look))) || {}).records || []; };
      let r = qy.isbn ? await ask('isbn:' + qy.isbn) : [];
      if (!r.length && qy.title) r = await ask(U.squash(words(qy.title) + ' ' + words(qy.author || '')));
      
      return r.map((d) => {
        const by = (re) => people(list(d.nonPresenterAuthors).filter((a) => a.type !== 'Corporate Name' && re.test(a.role || '')).map((a) => a.name));
        const se = list(d.series).map((x) => shelf(x.name, x.additional)).find(Boolean), isbns = list(d.isbns).map(U.isbn13).filter(Boolean);
        return S.make('Finna', { title: bare(d.shortTitle || d.title), subtitle: tidy(d.subTitle), authors: by(/kirjoittaja|tekijä|författare|author/i) || people(list(d.nonPresenterAuthors).filter((a) => !a.role).map((a) => a.name)), translators: by(/kääntäjä|översätt|transl/i), illustrators: by(/kuvittaja|illustr/i), publisher: tidy(list(d.publishers)[0]), date: U.date(d.year), language: lang(list(d.languages)[0], qy), isbn: isbns.includes(qy.isbn) ? qy.isbn : isbns[0] || '', pages: (String(list(d.physicalDescriptions)[0] || '').match(/(\d{2,4})\s*(?:s\b|sivua|sid|p\b|pages)/i) || [])[1] || '', tags: S.tags(list(d.subjects).flat()).slice(0, 8), description: U.htmlToText(list(d.summary)[0]), shelf: se, url: 'https://www.finna.fi/Record/' + q(d.id) });
      }).filter((c) => c.title);
    },
  };

  /* ---------- manga and light novels ----------
     These describe a whole series, so they supply the series name, creators and
     tags. The book keeps its own title, and a first-volume cover is not used. */
  function wholeSeries(source, qy, titles, more) {
    const want = [U.searchTitle(qy.fullTitle || ''), qy.title || '', (U.parseSeries(qy.fullTitle || '') || {}).series || ''].filter(Boolean);
    const best = uniq(titles).map((t) => [Math.max(...want.map((x) => S.alike(x, t))), t]).sort((a, b) => b[0] - a[0])[0];
    if (!best || best[0] < 0.8) return null;
    return S.make(source, Object.assign({ title: qy.fullTitle || qy.title, series: best[1], index: qy.index || (U.parseSeries(qy.fullTitle || '') || {}).index || '', lastResort: true, wholeSeries: true }, more));
  }
  const seriesName = (qy) => { const p = U.parseSeries(qy.fullTitle || ''); return (p && p.series) || qy.title; };
  const mangabaka = {
    id: 'mangabaka', name: 'MangaBaka', group: 'Manga and light novels', penalty: 0.03, when: S.looksLikeManga,
    async find(qy) {
      if (!qy.title) return [];
      await pace('mangabaka', 500);
      const d = await get('https://api.mangabaka.org/v1/series/search?limit=6&q=' + q(seriesName(qy)));
      return list(d && d.data).filter((x) => x && x.state === 'active').map((x) => {
        const other = Object.values(x.secondary_titles || {}).flat().map((t) => t && t.title), src = x.source || {};
        const ids = ['mangabaka:' + x.id, src.anilist && src.anilist.id && 'anilist:' + src.anilist.id, src.my_anime_list && src.my_anime_list.id && 'mal:' + src.my_anime_list.id];
        return wholeSeries('MangaBaka', qy, [x.title, x.romanized_title, x.native_title, ...other], { authors: list(x.authors).slice(0, 4).join(' & '), illustrators: list(x.artists).filter((a) => !list(x.authors).includes(a)).slice(0, 3).join(' & '), description: U.htmlToText(x.description), tags: S.tags(list(x.genres).map((g) => String(g).replace(/_/g, ' '))).slice(0, 8), ids: ids.filter(Boolean).join(', '), url: /^https:/.test(x.canonical_url) ? x.canonical_url : '', thumb: (((x.cover || {}).x150 || {}).x1) || '' });
      }).filter(Boolean);
    },
  };
  const kitsu = {
    id: 'kitsu', name: 'Kitsu', group: 'Manga and light novels', penalty: 0.04, when: S.looksLikeManga,
    async find(qy) {
      if (!qy.title) return [];
      await pace('kitsu', 400);
      const d = await get('https://kitsu.io/api/edge/manga?page[limit]=5&filter[text]=' + q(seriesName(qy)));
      return list(d && d.data).map((x) => { const a = x.attributes || {}; return wholeSeries('Kitsu', qy, [a.canonicalTitle, ...Object.values(a.titles || {}), ...list(a.abbreviatedTitles)], { description: U.htmlToText(a.synopsis), ids: 'kitsu:' + x.id, url: 'https://kitsu.app/manga/' + q(a.slug || x.id), thumb: (a.posterImage && a.posterImage.tiny) || '' }); }).filter(Boolean);
    },
  };

  /* ---------- libraries that answer in MARC, the usual catalogue format ---------- */
  function marc(source, home, qy, r) {
    const kids = (n) => [...r.children].filter((e) => e.localName === n);
    const leader = (kids('leader')[0] || {}).textContent || '';
    const control = (t) => ((kids('controlfield').find((e) => e.getAttribute('tag') === t) || {}).textContent || '');
    const fields = (re) => kids('datafield').filter((e) => re.test(e.getAttribute('tag')));
    const sub = (f, k) => (f ? [...f.children].filter((e) => e.getAttribute('code') === k).map((e) => U.squash(e.textContent)) : []);
    const size = sub(fields(/^300$/)[0], 'a').join(' ');
    if (leader[6] && leader[6] !== 'a') return null; // printed or electronic text only
    if (/\b(DVD|CDs?|mp3|disques?|discs?|Min\.|min\.)\b/.test(size)) return null;
    const t = fields(/^245$/)[0], title = [sub(t, 'a')[0], sub(t, 'n')[0], sub(t, 'p')[0]].filter(Boolean).map(tidy).join(', ');
    if (!title) return null;
    const names = fields(/^[17]00$/).map((f) => ({ name: sub(f, 'a')[0], first: f.getAttribute('tag') === '100', role: sub(f, '4').concat(sub(f, 'e')).join(' '), work: sub(f, 't').length })).filter((x) => x.name && !x.work);
    const by = (re) => people(names.filter((x) => re.test(x.role)).map((x) => x.name));
    const pub = fields(/^26[04]$/).find((f) => sub(f, 'b').length), code = control('008').slice(35, 38);
    const isbns = fields(/^020$/).flatMap((f) => sub(f, 'a')).map((x) => U.isbn13(x.split(/\s/)[0])).filter(Boolean);
    const se = fields(/^(490|8[03]0)$/).map((f) => shelf(sub(f, 't')[0] || sub(f, 'a')[0], sub(f, 'v')[0])).find(Boolean);
    return S.make(source, {
      title, subtitle: tidy((sub(t, 'b')[0] || '').replace(/^\[|\]$/g, '')).replace(/^(ein )?(roman|novela|novel|thriller|kriminalroman)$/i, ''), authors: people(names.filter((x) => x.first || /\baut\b/.test(x.role)).map((x) => x.name)),
      translators: by(/\btrl\b|transl|Übersetz|traduc|överset/i), illustrators: by(/\bill\b|illustr/i), editors: by(/\bedt\b|editor|Herausgeb/i),
      publisher: tidy(sub(pub, 'b')[0]), date: U.date((sub(pub, 'c')[0] || '').replace(/[^\d]+/g, ' ').trim()) || U.date(control('008').slice(7, 11)),
      language: lang(/^[a-z]{3}$/.test(code) ? code : sub(fields(/^041$/)[0], 'a')[0], qy), isbn: isbns.includes(qy.isbn) ? qy.isbn : isbns[0] || '',
      pages: (size.match(/(\d{2,4})\]?\s*(?:p\b|s\b|S\.|Seiten|pages|páginas|sider|עמ)/) || [])[1] || '',
      tags: S.tags(fields(/^65[05]$/).map((f) => sub(f, 'a')[0]).filter(Boolean)).slice(0, 8), description: U.htmlToText(sub(fields(/^520$/)[0], 'a')[0]), shelf: se, url: home,
    });
  }
  const xml = (t) => new DOMParser().parseFromString(t || '<x/>', 'text/xml');
  const alma = (id, name, short, base, home, codes) => ({
    id, name, group: 'By language', penalty: 0.015, when: inLangs(...codes),
    async find(qy) {
      const ask = async (c) => { await pace(id, 400); return [...xml(await get(base + '?version=1.2&operation=searchRetrieve&recordSchema=marcxml&maximumRecords=12&query=' + q(c), 'text')).getElementsByTagNameNS('http://www.loc.gov/MARC21/slim', 'record')]; };
      let r = qy.isbn ? await ask('alma.isbn=' + qy.isbn) : [];
      if (!r.length && qy.title) { const who = surname(qy.author || ''); r = await ask('alma.title="' + words(qy.title) + '"' + (who ? ' and alma.creator="' + who + '"' : '')); }
      return r.map((x) => marc(short, home, qy, x)).filter(Boolean);
    },
  });
  const spain = alma('bne', 'National Library of Spain', 'National Library of Spain', 'https://catalogo.bne.es/view/sru/34BNE_INST', 'https://catalogo.bne.es/', ['es', 'ca', 'gl', 'eu']);
  const austria = alma('onb', 'Austrian National Library', 'Austrian National Library', 'https://obv-at-oenb.alma.exlibrisgroup.com/view/sru/43ACC_ONB', 'https://search.onb.ac.at/', ['de']);
  const swiss = alma('swisscovery', 'Swisscovery (Swiss libraries)', 'Swisscovery', 'https://swisscovery.slsp.ch/view/sru/41SLSP_NETWORK', 'https://swisscovery.slsp.ch/', ['de', 'fr', 'it', 'rm']);
  const luxembourg = alma('bibnet', 'Luxembourg libraries', 'Luxembourg libraries', 'https://bibnet.alma.exlibrisgroup.com/view/sru/352LUX_BIBNET_NETWORK', 'https://www.a-z.lu/', ['lb', 'fr', 'de']);
  const bibsys = alma('bibsys', 'Bibsys (Norwegian academic libraries)', 'Bibsys', 'https://bibsys.alma.exlibrisgroup.com/view/sru/47BIBSYS_NETWORK', 'https://bibsys-almaprimo.hosted.exlibrisgroup.com/', ['no']);
  const israel = alma('nli', 'National Library of Israel', 'National Library of Israel', 'https://nli.alma.exlibrisgroup.com/view/sru/972NNL_INST', 'https://www.nli.org.il/', ['he', 'yi']);

  /* ---------- National Library of France ---------- */
  const bnf = {
    id: 'bnf', name: 'National Library of France', group: 'By language', penalty: 0.015, when: inLangs('fr'),
    async find(qy) {
      const DC = 'http://purl.org/dc/elements/1.1/';
      const ask = async (c) => { await pace('bnf', 1200); return [...xml(await get('https://catalogue.bnf.fr/api/SRU?version=1.2&operation=searchRetrieve&recordSchema=dublincore&maximumRecords=10&query=' + q(c), 'text')).getElementsByTagNameNS('http://www.openarchives.org/OAI/2.0/oai_dc/', 'dc')]; };
      let r = qy.isbn ? await ask('bib.isbn any "' + qy.isbn + '"') : [];
      if (!r.length && qy.title) { const who = surname(qy.author || ''); r = await ask('bib.title all "' + words(qy.title) + '"' + (who ? ' and bib.author all "' + who + '"' : '')); }
      return r.map((d) => {
        const all = (n) => [...d.getElementsByTagNameNS(DC, n)].map((e) => U.squash(e.textContent));
        if (!all('type').some((t) => /text/i.test(t))) return null;
        const names = all('creator').concat(all('contributor')).map((s) => { const m = s.match(/^(.*?(?:\([^)]*\))?)\.\s+([^.]+)$/) || [0, s, '']; return { name: m[1], role: m[2] }; });
        const by = (re) => people(names.filter((x) => re.test(x.role)).map((x) => x.name));
        const t = (all('title')[0] || '').split(' / ')[0].split(' : '), ark = all('identifier').find((i) => /ark:/.test(i)) || '';
        const isbns = all('identifier').filter((i) => /^ISBN/i.test(i)).map((i) => U.isbn13(i.replace(/^ISBN\s*/i, '').split(' ')[0])).filter(Boolean);
        const co = (all('description').find((x) => /^Collection\s*:/.test(x)) || '').replace(/^Collection\s*:\s*/, '').split(' ; ');
        return S.make('National Library of France', { title: tidy(t[0]), subtitle: tidy(t.slice(1).join(': ')), authors: by(/^Auteur du texte|^Auteur$|^Scénariste/i), translators: by(/Traducteur/i), illustrators: by(/Illustrateur|Dessinateur/i), editors: by(/Éditeur scientifique/i), publisher: (all('publisher')[0] || '').replace(/\s*\([^)]*\)\s*$/, ''), date: U.date(all('date')[0]), language: lang(all('language')[0], qy), isbn: isbns.includes(qy.isbn) ? qy.isbn : isbns[0] || '', pages: ((all('format')[0] || '').match(/(\d{2,4})\s*p\b/) || [])[1] || '', tags: S.tags(all('subject')).slice(0, 6), shelf: shelf(co[0], co[1]), url: ark.replace(/^http:/, 'https:') });
      }).filter((c) => c && c.title);
    },
  };

  /* ---------- Libris: Swedish libraries ---------- */
  const libris = {
    id: 'libris', name: 'Libris (Sweden)', group: 'By language', penalty: 0.015, when: inLangs('sv'),
    async find(qy) {
      const ask = async (c) => { await pace('libris', 400); return list((((await get('https://libris.kb.se/xsearch?format=json&n=10&query=' + q(c))) || {}).xsearch || {}).list); };
      let r = qy.isbn ? await ask('isbn:' + qy.isbn) : [];
      if (!r.length && qy.title) { const who = surname(qy.author || ''); r = await ask('tit:(' + words(qy.title) + ')' + (who ? ' förf:(' + who + ')' : '')); }
      return r.filter((d) => !d.type || /book|bok/i.test(d.type)).map((d) => { const isbns = list(d.isbn).map(U.isbn13).filter(Boolean), t = String(list(d.title)[0] || '').split(' : '); return S.make('Libris', { title: tidy(t[0]), subtitle: tidy(t.slice(1).join(': ')), authors: people(list(d.creator).slice(0, 3)), publisher: tidy((list(d.publisher).find(Boolean) || '').split(' : ').pop()), date: U.date(String(list(d.date)[0] || '').replace(/[^\d-]/g, '')), language: lang(list(d.language)[0], qy), isbn: isbns.includes(qy.isbn) ? qy.isbn : isbns[0] || '', url: String(d.identifier || '').replace(/^http:/, 'https:') }); }).filter((c) => c.title);
    },
  };

  /* ---------- National Library of Norway ---------- */
  const norway = {
    id: 'nbno', name: 'National Library of Norway', group: 'By language', penalty: 0.015, when: inLangs('no'),
    async find(qy) {
      const ask = async (c) => { await pace('nbno', 300); return list((((await get('https://api.nb.no/catalog/v1/items?size=10&filter=' + q('mediatype:bøker') + '&q=' + q(c))) || {})._embedded || {}).items); };
      let r = qy.isbn ? await ask('isbn:' + qy.isbn) : [];
      if (!r.length && qy.title) r = await ask(U.squash(qy.title + ' ' + (qy.author || '')));
      return r.map((x) => { const d = x.metadata || {}, o = d.originInfo || {}, isbns = list((d.identifiers || {}).isbn13).map(U.isbn13).filter(Boolean), t = String(d.title || '').split(' : '); return S.make('National Library of Norway', { title: tidy(t[0]), subtitle: tidy(t.slice(1).join(': ')), authors: people(list(d.creators).slice(0, 1)), publisher: tidy(o.publisher), date: U.date(o.issued), language: lang((list(d.languages)[0] || {}).code, qy), isbn: isbns.includes(qy.isbn) ? qy.isbn : isbns[0] || '', pages: d.pageCount ? String(d.pageCount) : '', url: 'https://www.nb.no/items/' + q(x.id) }); }).filter((c) => c.title);
    },
  };

  /* ---------- Japan and Brazil ---------- */
  const jname = (s) => uniq(String(s || '').replace(/\s*[／/\[［(（]?(著|作|原作|文|編|訳|画|絵|イラスト)+[\]］)）]?(?=\s|$|,)/g, '').split(/\s*[;、]\s*|\s{1,}(?=\S+[,／])/).map((n) => U.squash(n.replace(/,?\s*\d{4}-(\d{4})?/, '').replace(/\s*,\s*/g, /[\u3040-\u9fff]/.test(n) ? '' : ' ')))).slice(0, 4).join(' & ');
  const openbd = {
    id: 'openbd', name: 'openBD (Japan)', group: 'By language', penalty: 0.015, when: (qy) => /^9784/.test(qy.isbn || ''),
    async find(qy) {
      await pace('openbd', 300);
      const d = list(await get('https://api.openbd.jp/v1/get?isbn=' + qy.isbn))[0]; if (!d || !d.summary || !d.summary.title) return [];
      const s = d.summary, texts = list(((d.onix || {}).CollateralDetail || {}).TextContent), about = texts.find((t) => /^0?3$/.test(t.TextType)) || texts.find((t) => /^0?2$/.test(t.TextType)), when = String(s.pubdate || '').replace(/\D/g, '');
      return [S.make('openBD', { title: U.squash(s.title), series: s.volume ? U.squash(s.title) : '', index: U.toNumber(s.volume), authors: jname(s.author), publisher: U.squash(s.publisher), date: U.date([when.slice(0, 4), when.slice(4, 6), when.slice(6, 8)].filter(Boolean).join('-')), language: 'ja', isbn: qy.isbn, description: U.htmlToText(about && about.Text), url: 'https://www.hanmoto.com/bd/isbn/' + qy.isbn, thumb: /^https:/.test(s.cover || '') ? s.cover : '' })];
    },
  };
  const cinii = {
    id: 'cinii', name: 'CiNii (Japanese academic libraries)', group: 'By language', penalty: 0.015, when: inLangs('ja'),
    async find(qy) {
      const ask = async (c) => { await pace('cinii', 1000); return list((list(((await get('https://ci.nii.ac.jp/books/opensearch/search?' + c + '&format=json')) || {})['@graph'])[0] || {}).items); };
      let r = qy.isbn ? await ask('isbn=' + qy.isbn) : [];
      if (!r.length && qy.title) r = await ask('title=' + q(qy.title) + (qy.author ? '&author=' + q(U.squash(qy.author).replace(/([\u3040-\u9fff])\s+(?=[\u3040-\u9fff])/g, '$1')) : ''));
      return r.slice(0, 10).map((d) => { const isbns = list(d['dcterms:hasPart']).map((x) => U.isbn13(x['@id'])).filter(Boolean), t = String(d.title || '').split(' : '); return S.make('CiNii', { title: tidy(t[0]), subtitle: tidy(t.slice(1).join(': ')), authors: jname(d['dc:creator']), publisher: tidy(list(d['dc:publisher'])[0]), date: U.date(String(d['dc:date'] || '').replace(/\./g, '-')), isbn: isbns.includes(qy.isbn) ? qy.isbn : isbns[0] || '', url: String((d.link || {})['@id'] || '').replace(/^http:/, 'https:') }); }).filter((c) => c.title);
    },
  };
  const caps = (s) => (s && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()).replace(/\s(De|Da|Do|Dos|Das|E)(?=\s)/g, (m) => m.toLowerCase()) : s || '');
  const brasil = {
    id: 'brasilapi', name: 'BrasilAPI (Brazil)', group: 'By language', penalty: 0.015, when: (qy) => /^978(65|85)/.test(qy.isbn || ''),
    async find(qy) {
      await pace('brasilapi', 400);
      const d = await get('https://brasilapi.com.br/api/isbn/v1/' + qy.isbn); if (!d || !d.title) return [];
      return [S.make('BrasilAPI', { title: caps(U.squash(d.title)), subtitle: caps(U.squash(d.subtitle)), authors: list(d.authors).slice(0, 1).map((a) => caps(person(a))).join(' & '), publisher: U.squash(d.publisher), date: U.date(d.year), language: 'pt', isbn: qy.isbn, pages: d.page_count ? String(d.page_count) : '', description: U.htmlToText(d.synopsis), tags: S.tags(list(d.subjects)).slice(0, 8), url: 'https://brasilapi.com.br/docs#tag/ISBN' })];
    },
  };

  const germany = S.all.find((s) => s.id === 'dnb');
  Object.assign(germany, { group: 'By language', when: inLangs('de') });
  S.all.push(inventaire, wikidata, wikipedia, mangabaka, kitsu, finna, bnf, austria, swiss, luxembourg, spain, libris, norway, bibsys, openbd, cinii, israel, brasil);
})();
