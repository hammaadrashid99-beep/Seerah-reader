# Nass — Arabic Book Reader

Nass is a general-purpose Arabic PDF reading workspace. It is designed for books and long-form texts, not one particular subject.

## Features

- Keep multiple PDFs in a private, browser-local library.
- Read scanned and text-based PDFs with page navigation, zoom and reading progress.
- Run Arabic OCR on the current page and tap recognised words.
- Look up words in your local glossary and online Arabic dictionary sources.
- Use an optional context engine to identify likely lemmas, retrieve dictionary evidence and choose a sense that fits the sentence.
- Store general vocabulary and passage-specific meanings separately.
- Explore imported roots and word families.
- Export and import vocabulary and contextual examples as JSON.
- Import a local legacy dict.js file from the earlier Arabic-WebsiteHR project. The file is read from your device; the dataset is not bundled or fetched by this repository.

## Run locally

Serve the repository over HTTP instead of opening index.html as a file URL. For example:

    python -m http.server 8000

Then open http://localhost:8000.

For GitHub Pages, publish the main branch from the repository root.

## Local storage and privacy

- PDF files, reading progress, glossary entries, contextual examples and cached results are stored in this browser's IndexedDB.
- The PDFs and page images are not uploaded by the reader.
- PDF.js renders the local PDF. Tesseract.js and its Arabic language data are downloaded from their configured CDNs when OCR is first enabled; recognition runs in the browser.
- If the optional context engine is connected, Nass sends the selected Arabic word, the OCR line and nearby OCR text, plus a small set of relevant local glossary entries, to the Cloudflare Worker. The Worker sends the text to its language model and the candidate words to WiktAPI. The PDF file and page image are not sent.
- Cloud-based contextual analysis is not offline. Successful contextual analyses and dictionary lookups can be cached locally for later use.
- Browser storage can be cleared by the browser or operating system. Export your vocabulary regularly.

## Context-aware dictionary engine

The lookup process is designed as two stages:

1. The language model proposes likely dictionary headwords (lemmas), grammatical form, part of speech and root from the selected word and its surrounding passage. It should account for attached particles/pronouns and common inflection.
2. Nass retrieves Arabic entries for those candidate headwords, combines them with relevant local glossary entries, then asks the model to choose a meaning supported by the retrieved evidence.

The model must return an insufficient-evidence result rather than invent a definition when no suitable dictionary evidence is retrieved. The result includes the proposed lemma, root, explanation, certainty, supporting definitions and source links.

### Dictionary quality and limitations

The context Worker now searches two lexical sources: WiktAPI (Wiktionary-derived entries) and a bundled, compact Arramooz Alwaseet dataset. Arramooz contributes 24,312 deduplicated noun/derivative entries with roots, source forms, grammatical categories, patterns, vocalized forms and Arabic definitions. The Worker searches candidate lemmas against those records and can add a small number of related entries sharing the same root, allowing the model to distinguish a participle from its verb or verbal noun. Arramooz definitions are often in Arabic; the model interprets those definitions to produce an English contextual gloss. This is evidence-based assistance, not a guarantee of scholarly accuracy. Coverage is still incomplete, and the dataset's quality and age vary by entry.

The existing local dictionary importer is important: an imported dictionary can supplement the online results. The context engine can use the selected entry and nearby entries in the same imported root family as additional evidence. The original Arabic-WebsiteHR repository did not have a repository-level licence when checked, so this project does not redistribute its dictionary data. Import only a local copy that you have permission to use.

For classical or difficult texts, consult a reliable lexicon as well. Arabic Almanac provides root-based access to references including Hans Wehr and Lane's Lexicon: https://www.ejtaal.net/. Nass links to this resource rather than copying copyrighted dictionary entries or page images.

### Deploying the optional context engine

GitHub Pages is static hosting and must not contain a private model credential. The optional service is kept in the worker folder and is designed for Cloudflare Workers AI.

1. Review Cloudflare Workers AI availability, account terms and current pricing before enabling it. Do not enable paid usage without the account holder's permission.
2. Install the current Wrangler CLI and authenticate to your own Cloudflare account.
3. From the worker folder, deploy the Worker:

       npx wrangler login
       npx wrangler deploy

4. The Worker configuration includes an AI binding and a basic approximate per-client rate limit. Change the rate-limit namespace ID in wrangler.toml if it is already used in your Cloudflare account.
5. Copy the deployed Worker base URL, which will look like https://nass-arabic-context.YOUR-SUBDOMAIN.workers.dev.
6. Edit config.js and set aiEndpoint to that base URL. Do not add /meaning to the URL and never put a Cloudflare API token or model secret in config.js.
7. Commit and push config.js so GitHub Pages can load the endpoint.

The rate limit is a basic abuse deterrent, not a strict billing cap. Cloudflare documents that its rate-limit counters are approximate and local to Cloudflare locations. Shared mobile or household IP addresses may also share an allowance. Review the current documentation before exposing a public worker:
https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/

The context engine is not connected while config.js has an empty aiEndpoint. The reader will continue to use its local glossary and Wiktionary fallback until the Worker has been deployed and configured.

## OCR notes

OCR is an estimate. Scan quality, page contrast, font, calligraphy, diacritics and layout affect recognition. The reader recognises only the current page when requested and creates clickable word regions over the original page image. Check doubtful OCR spellings against the PDF.

## Vocabulary backups

The vocabulary JSON export contains general glossary entries and contextual examples. Keep a backup before clearing browser data or changing devices. The separately exported offline dictionary cache contains machine-extracted dictionary records and should be checked against its source.

## Attribution and licences

Nass is an independent implementation inspired by the Arabic reading and tap-to-look-up experience in Arabic-Website by @ahmadar080608-cloud:
https://github.com/ahmadar080608-cloud/Arabic-Website

Nass does not copy or redistribute that project's source files or dictionary dataset. The original repository did not contain a repository-level licence file when checked; this project therefore does not assume permission to reuse them.

The Nass application code and its small starter glossary are released under the MIT License in LICENSE.

Third-party components:
- Mozilla PDF.js — Apache-2.0: https://github.com/mozilla/pdf.js
- Tesseract.js — Apache-2.0: https://github.com/naptha/tesseract.js
- WiktAPI — structured data derived from Wiktionary: https://wiktapi.dev/
- Wiktionary contributions — Creative Commons Attribution-ShareAlike terms: https://en.wiktionary.org/wiki/Wiktionary:Copyrights
- Cloudflare Workers AI — hosted inference; see the current model and pricing documentation: https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/

Nass is not affiliated with or endorsed by the authors of these third-party projects.


## Dictionary coverage roadmap and source policy

Nass currently uses a local personal glossary plus the English Wiktionary Arabic-definition endpoint. This is useful for breadth but is not a specialist classical lexicon, and missing entries are expected. The reader now generates a larger ranked set of conservative lookup forms (exact spelling first, then attached particles/article, then possible attached pronouns) before querying Wiktionary. It never treats a guessed root as a verified lemma.

The project [wizsk/arabic_lexicons](https://github.com/wizsk/arabic_lexicons) is a strong research candidate: its README describes 11 offline lexicons, and its source tree includes a bundled SQLite database and a schema for entries such as Lisān al-ʿArab, Maqāyīs al-Lugha, Lane's Lexicon and other dictionaries. Its own Sources.md states that some included modern dictionaries have less certain source status. The database is not bundled by Nass at this stage: a top-level GPL-3.0 software licence does not by itself prove that every bundled dataset is safe to redistribute, and a 47.7 MB archive is too large to add blindly to a GitHub Pages repository.

[Arramooz Alwaseet](https://github.com/linuxscout/arramooz) is now integrated as a separate data component. Nass includes a deduplicated subset of 24,312 entries drawn from the upstream noun datasets (active/passive participles, verbal nouns and other noun classes). The compact JSON shards preserve headword, root, underlying/source form, grammatical category, pattern, Arabic definition and vocalized form. The upstream project identifies its data/software as GPL-2.0; the licence text and attribution are included in `data/ARRAMOOZ-LICENSE.txt` and `data/ARRAMOOZ-NOTICE.md`. This dataset provides Arabic definitions and morphology, not ready-made English translations. It is kept separate from the MIT-licensed Nass application code.

Nass will keep its MIT application code separate from third-party lexicon datasets. Before importing any dataset, record the exact upstream source, licence, version, attribution and redistribution conditions. Do not include Hans Wehr or modern dictionary data unless the rights to redistribute that exact dataset are clear.

Google Cloud Translation has deliberately been removed. Nass does not require a paid translation API.
