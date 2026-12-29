# Tomewright <a href='https://ko-fi.com/christianjameswatkins' target='_blank'><img height='35' align='right' style='border:0px;height:46px;' src='https://storage.ko-fi.com/cdn/kofi1.png?v1' border='0' alt='Buy Me a Coffee at ko-fi.com' /></a>

<a href="https://tomewright.github.io/"><img src="https://raw.githubusercontent.com/Tomewright/.github/main/profile/banner.png" alt="Tomewright: mend damaged ePubs, fill in what's missing" width="100%"></a>

**[Open Tomewright](https://tomewright.github.io/)**

Repairs damaged ePubs and fills in their details, entirely in the browser. No server, account or subscription.

## Using it

1. Add as many ePubs as you like. Each is checked, repaired and searched for automatically.
2. To search again, press **Find details** for one book or **Find all details** for the rest. One click asks every source and fills in everything found.
3. Work down the list. Changed details are marked with where they came from, and can be undone.
4. Press **Mark as fixed and go to next** (Ctrl + Enter), or accept every strong match at once.
5. Download the fixed books. Several arrive as one zip; Chrome and Edge can also save straight to a folder.

Original files are never changed. The app is dark by default. Choose the light theme on the start page or in Settings.

## What it repairs

- Cut-short downloads and missing or damaged archive indexes
- Missing, misplaced or wrong `mimetype`, `container.xml` and package (OPF) files
- Unclosed tags, bad characters, undefined entities and wrong text encodings
- Files listed but missing, present but not listed, or listed with the wrong name or type
- Broken or missing reading order, contents list, cover marker, unique ID, language and title

It cannot bring back text that is no longer in the file, and it does not remove DRM. It says so when either applies.

## Details it fills in

Title, subtitle, title sort, authors, author sort, series and number, publisher, publication date, language, tags, ISBN, ASIN, other catalogue IDs, rating, page count, translators, illustrators, editors, rights, description and cover.

Series is written both as `calibre:series` / `calibre:series_index` and, in ePub 3, as `belongs-to-collection`, so Calibre and Kavita both read it.

## Where details come from

| Source | How | Key needed |
|---|---|---|
| The book itself | Copyright page, title and file name | No |
| Open Library | Direct | No |
| Apple Books | Direct, in a sealed frame | No |
| Amazon covers | Direct, by ISBN or ASIN | No |
| Inventaire, Wikidata, Wikipedia | Direct | No |
| Google Books | Direct | Your own free key (Settings) |
| Amazon and Goodreads pages | The **Send to Tomewright** bookmark | No |

These are asked only when they are likely to hold the book:

| Books | Sources |
|---|---|
| Manga and light novels | MangaBaka, Kitsu |
| French | National Library of France, Swisscovery, Luxembourg libraries |
| German | German National Library, Austrian National Library, Swisscovery, Luxembourg libraries |
| Finnish | Finna |
| Italian | Swisscovery |
| Spanish, Catalan, Galician, Basque | National Library of Spain |
| Swedish | Libris |
| Norwegian | National Library of Norway, Bibsys |
| Japanese | openBD (by ISBN), CiNii |
| Portuguese, with a Brazilian ISBN | BrasilAPI |
| Hebrew | National Library of Israel |

None of these needs a key. The language comes from the book, its ISBN or the script of its title. Each source can be turned off in Settings, and one that fails three times running is skipped for five minutes.

The newer sources fill gaps and never replace a series or description already in the book. Wikipedia text is used only when nothing else has a description, and is marked with its licence.

Amazon and Goodreads do not let other websites read their pages, and Amazon offers no open book API. The bookmark gets round the need for one: it reads the page you already have open and hands the details to the app. If Amazon changes its page layout, the selectors to update are in `js/clipper.js`.

Do not put a Google key in the code: the repository is public. Enter it in Settings, where it stays in your browser.

## Files

| File | Job |
|---|---|
| `js/zip.js` | Reads damaged archives, writes correct ones |
| `js/markup.js` | Repairs XML and HTML |
| `js/repair.js` | The repair steps |
| `js/opf.js` | Reads and writes book details |
| `js/sources.js` | Book databases, matching and merging |
| `js/libraries.js` | The library, Wikimedia and manga databases |
| `js/clipper.js` | The Amazon and Goodreads bookmark |
| `js/app.js` | The screen |
| `css/app.css` | Colours and layout |
| `fonts/` | The Inter font, so nothing is loaded from elsewhere |

## Data credits

- [MangaBaka](https://mangabaka.org/) data is licensed [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) and includes data from [other providers](https://mangabaka.org/api). It is free for non-commercial use only, so check its [terms](https://mangabaka.org/about/data-license-noncommercial) if you run your own copy, or turn it off.
- Wikipedia text is licensed [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- Other details belong to the services named above.

## Included software

Includes [fflate](https://github.com/101arrowz/fflate) (MIT) and the [Inter](https://github.com/rsms/inter) font (SIL Open Font License).
