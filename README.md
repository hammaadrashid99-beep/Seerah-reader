# SiraReader — قارئ السيرة

A focused, static Arabic PDF reader with on-demand Arabic OCR and a reusable personal vocabulary bank.

## Features

- Add multiple PDF files to a private, browser-local library (IndexedDB).
- Open long PDFs one page at a time, with page navigation, fit-to-width, zoom, and resume-at-last-page.
- Run Arabic OCR only when requested, on the page currently being read.
- Tap a recognised Arabic word to open the lookup panel.
- See a starter glossary of common Seerah terms; add, edit, and remove your own definitions.
- Vocabulary saved once is available for every PDF opened in this browser.
- Export and import a portable JSON vocabulary file.
- Optional importer for a locally selected `dict.js` file from the reader that inspired this project. The dictionary data is not bundled in this repository; import only material you have permission to use.

## Run locally

Because this app fetches JSON and loads PDF/OCR libraries, serve the folder over HTTP rather than opening `index.html` as a `file://` URL.

For example, with Python installed:

```bash
python -m http.server 8000
```

Then open <http://localhost:8000>.

For GitHub Pages, publish the repository's `main` branch from `/(root)`.

## Data and privacy

- PDF files and glossary entries are kept in the current browser's IndexedDB.
- PDFs are not uploaded to this repository or sent to a SiraReader server.
- PDF.js receives the local PDF bytes in the browser.
- Tesseract.js downloads its JavaScript runtime and Arabic language data from the configured CDNs when OCR is first enabled. OCR runs locally in the browser after those assets load.
- Browser storage can be cleared by the browser or operating system. Export your vocabulary regularly if it matters to you.
- The app has no cloud account or sync service.

## OCR notes

OCR results are estimates. Scan quality, page contrast, font, calligraphy, diacritics, and page layout affect recognition. The reader only recognises the current page when you press **Recognise Arabic words**. It creates clickable word regions over the original page image. The page itself is not modified. Check the recognised spelling before saving a new glossary entry.

## Vocabulary format

Exported files use this structure:

```json
{
  "schema": "sirareader-vocab",
  "version": 1,
  "entries": [
    {
      "word": "الهِجْرَةُ",
      "translation": "migration; the Hijrah",
      "root": "ه ج ر",
      "type": "Noun",
      "note": "A migration.",
      "source": "Personal glossary"
    }
  ]
}
```

The app also accepts a locally selected legacy `dict.js` file in the original site's `window.DICT` format, extracting its vocabulary entry array into the user's local glossary. It does not fetch or embed that dictionary automatically.

## Attribution and licence

SiraReader is an independent implementation inspired by the Arabic reading and tap-to-look-up experience in [Arabic-Website](https://github.com/ahmadar080608-cloud/Arabic-Website) by [@ahmadar080608-cloud](https://github.com/ahmadar080608-cloud). The original project is credited as inspiration. SiraReader does not copy or redistribute its source files or its dictionary dataset. The original repository did not have a repository-level licence file when checked; therefore this project does not assume that its code or vocabulary may be reused.

The SiraReader code and the small starter glossary in this repository are released under the MIT License in `LICENSE`.

Third-party components are loaded from their respective CDNs and retain their own licences:

- [Mozilla PDF.js](https://github.com/mozilla/pdf.js) — Apache-2.0.
- [Tesseract.js](https://github.com/naptha/tesseract.js) — Apache-2.0.
- Arabic OCR language data is downloaded from the Tesseract.js language-data endpoint; see the upstream [tessdata](https://github.com/tesseract-ocr/tessdata) project for language-data details.

SiraReader is not affiliated with or endorsed by the authors of those projects.

### Importing your previous vocabulary

If you have a local copy of the previous website's `dict.js` file, choose **Vocabulary → Import old dict.js** and select that file. SiraReader reads its vocabulary entries into the current browser's IndexedDB and leaves the source file unchanged. This importer is included for migration convenience; the legacy dictionary itself is deliberately not bundled or automatically fetched. Keep the imported dataset private unless you can confirm its redistribution rights.


## Roots and verb-form explorer

The Vocabulary area can group locally imported entries by their supplied root and display the word family. The verb explorer classifies entries using the tense and morphology labels present in the imported dictionary (for example, past, present, imperative, jussive, subjunctive, maṣdar, active participle, and passive participle). It displays available entries only; it does not invent missing conjugations.

The word lookup also offers a cautious attached-pronoun suggestion when removing a common suffix produces a base form that is already present in the local vocabulary. This is heuristic assistance, not a full morphological parse, and should be checked against context.

### Research and dictionary sources

- [Arabic-WebsiteHR dictionary importer](https://github.com/hammaadrashid99-beep/Arabic-WebsiteHR): imported locally by the user; not redistributed by this repository.
- [CAMeL Morph](https://github.com/CAMeL-Lab/camel_morph): MSA morphological data, with the published v1.0 database identified by its authors as CC BY 4.0. The full database is large and requires a compatible morphology engine; it is not currently bundled into this static app.
- [Arabic WordNet 4.0](https://github.com/Salah-Sal/arabic-wordnet-v4): CC BY 4.0 lexical-semantic dataset. Its definitions and structure are not equivalent to a Hans Wehr Arabic-English dictionary, so it is not presented as one here.
- [Arramooz](https://github.com/linuxscout/arramooz): an Arabic morphology dictionary distributed under GPL; its data is not bundled here.
- [Arabic Almanac](https://www.ejtaal.net/) provides root-based access to Hans Wehr, Lane's Lexicon, Hava and other dictionaries. Use it as an external reference by searching for the root; SiraReader does not reproduce the copyrighted entries or page images.
- Hans Wehr is a copyrighted dictionary. This project links to references rather than copying its entries.

The currently implemented family and conjugation views rely on roots and grammatical notes in the vocabulary imported into the browser. If an imported dataset lacks roots or verb labels, the corresponding explorer will have less coverage.


## Online dictionary fallback

When a selected OCR word has no local glossary match, SiraReader can query the English Wiktionary REST definition endpoint for the exact spelling and a small number of cautious prefix-stripped alternatives. It displays the Arabic-language entry's English glosses and part of speech, then links to the source page. Results are cached in IndexedDB for 30 days and can be saved to the user's personal glossary.

Only the selected word string is sent to Wiktionary; the PDF, page image, and surrounding text are not sent. The feature requires an internet connection. Wiktionary is community-edited, can contain dialect or multiple senses, and does not guarantee that every OCR token has an entry. Check the definition against the sentence and a root-based reference.

Wiktionary definition text is available under Creative Commons Attribution-ShareAlike terms (CC BY-SA 4.0 for current contributions; older material may have earlier compatible terms). Each displayed result links to its Wiktionary source page. See [Wiktionary's reuse terms](https://en.wiktionary.org/wiki/Wiktionary:Copyrights) and [the CC BY-SA 4.0 licence](https://creativecommons.org/licenses/by-sa/4.0/).


## Translation-first lookup and local storage

Word lookup prioritises the imported personal/local vocabulary. If no local match exists, the Wiktionary fallback separates lexical English glosses from purely grammatical descriptions such as “plural of …”, “verbal noun of …”, or “past tense of …”. The first direct gloss is the main displayed meaning; other meanings and form notes are placed in collapsed sections.

Successful Wiktionary lookups are cached in IndexedDB on the current browser with no automatic expiry. They remain available offline on that browser until site data is cleared. The Vocabulary page reports the number of offline cached lookups and can export them as a JSON backup. The separately saved personal vocabulary remains editable and exportable as before.

**Quality limitation:** Wiktionary is machine-extracted/community-edited and may contain wrong senses, archaic meanings, homonyms or incomplete coverage. SiraReader now refuses to display a morphology-only result as if it were a translation, but no automatic dictionary can guarantee the correct contextual meaning for every word. Prefer a checked entry in your imported glossary; verify ambiguous words against the sentence and a trusted lexicon.

Local dictionary matching now prefers the exact Arabic spelling after removing vowel marks. A looser orthographic match is used only when it finds one unique entry; ambiguous matches are not automatically translated. Common attached conjunctions are tried as separate fallback candidates, and attached pronouns are not stripped to guess a translation.


## Context-aware meanings across books

The reader groups recognised OCR words into approximate page lines and captures nearby lines around the selected word. The lookup panel shows that passage context alongside dictionary meanings, so a reader can distinguish a word's general gloss from what it means in the sentence.

A user can select a Wiktionary gloss as the meaning for the current passage, or enter a checked translation manually. These contextual meanings are stored separately from the general headword glossary, so the same Arabic word can have different senses in different passages. When that word is selected in another PDF, earlier saved examples are shown as references rather than silently applied as the new translation.

Contextual examples are stored locally in IndexedDB and are included in the vocabulary JSON export/import. The PDF and page image are not uploaded. The nearby text is assembled from OCR and may contain recognition errors. This feature does not claim to provide automatic AI translation or to decide a sense without review; the reader chooses and saves the context-specific meaning.
