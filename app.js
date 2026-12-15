/* Nass — independent Arabic PDF reader and personal vocabulary bank.
 * PDF.js and Tesseract.js are loaded on demand from their published CDN builds.
 */
(() => {
  'use strict';

  const DB_NAME = 'siraReaderLocal';
  const DB_VERSION = 4;
  const BOOKS = 'books';
  const VOCAB = 'vocab';
  const LOOKUP_CACHE = 'lookupCache';
  const CONTEXT_MEANINGS = 'contextMeanings';
  const CONTEXT_AI_CACHE = 'contextAiCache';
  const PDFJS_VERSION = '3.11.174';
  const TESSERACT_VERSION = '5.1.1';
  const PDFJS_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.min.js`;
  const PDFJS_WORKER_URL = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${PDFJS_VERSION}/pdf.worker.min.js`;
  const TESSERACT_URL = `https://cdn.jsdelivr.net/npm/tesseract.js@${TESSERACT_VERSION}/dist/tesseract.min.js`;
  const TESSERACT_WORKER_URL = `https://cdn.jsdelivr.net/npm/tesseract.js@${TESSERACT_VERSION}/dist/worker.min.js`;
  const TESSERACT_CORE_URL = `https://cdn.jsdelivr.net/npm/tesseract.js-core@${TESSERACT_VERSION}`;
  const ARABIC_LANG_URL = 'https://tessdata.projectnaptha.com/4.0.0';

  const $ = selector => document.querySelector(selector);
  const state = {
    dbPromise: null, pdfjsPromise: null, tesseractPromise: null, ocrWorkerPromise: null,
    activeBook: null, pdfDocument: null, page: 1, zoom: 1, ocrEnabled: false,
    ocrRun: 0, activeOcrProgressRun: 0, renderTask: null, canvas: null,
    objectUrl: null, toastTimer: null, vocabCache: []
  };

  function notify(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
  }

  function openDatabase() {
    if (state.dbPromise) return state.dbPromise;
    state.dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB is not available in this browser.')); return; }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(BOOKS)) db.createObjectStore(BOOKS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(VOCAB)) db.createObjectStore(VOCAB, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(LOOKUP_CACHE)) db.createObjectStore(LOOKUP_CACHE, { keyPath: 'key' });
        if (!db.objectStoreNames.contains(CONTEXT_MEANINGS)) db.createObjectStore(CONTEXT_MEANINGS, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(CONTEXT_AI_CACHE)) db.createObjectStore(CONTEXT_AI_CACHE, { keyPath: 'key' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open local storage.'));
      request.onblocked = () => reject(new Error('Close another Nass tab to finish opening local storage.'));
    });
    return state.dbPromise;
  }

  async function dbRequest(storeName, mode, operation, value) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const store = transaction.objectStore(storeName);
      let request;
      if (operation === 'getAll') request = store.getAll();
      else if (operation === 'get') request = store.get(value);
      else if (operation === 'delete') request = store.delete(value);
      else request = store.put(value);
      let result;
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error || new Error('Local database request failed.'));
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error || new Error('Local database transaction failed.'));
      transaction.onabort = () => reject(transaction.error || new Error('Local database transaction was aborted.'));
    });
  }

  // Canonical spelling normalisation only. Do not strip articles/clitics or
  // merge ة with ه: those operations create false dictionary matches.
  function normaliseArabic(value) {
    return String(value || '').normalize('NFC')
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي')
      .replace(/[،؛:,.!?؟()\[\]{}«»"“”'’ـ]/g, '')
      .replace(/\s+/g, '').trim();
  }
  const vocabKey = word => normaliseArabic(word);

  function normaliseRoot(value) {
    return String(value || '').normalize('NFC')
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي')
      .replace(/[^ء-ي]/g, '');
  }

  function extractPronounLabel(note) {
    const value = String(note || '');
    const quoted = value.match(/[“"]([^”"]+)[”"]/);
    if (quoted) return quoted[1].replace(/\s+form$/i, '').trim();
    if (/\bplural\b/i.test(value)) return 'plural';
    return '';
  }

  function classifyMorphology(entry) {
    const note = String(entry.note || '').toLowerCase();
    if (/past tense|past of|ماض/.test(note)) return 'past';
    if (/present tense|present of|مضارع/.test(note)) return 'present';
    if (/command|imperative|amr|أمر/.test(note)) return 'imperative';
    if (/jussive|majz|مجزوم/.test(note)) return 'jussive';
    if (/subjunctive|mansub|منصوب/.test(note)) return 'subjunctive';
    if (/verbal noun|masdar|maṣdar|مصدر/.test(note)) return 'verbal noun';
    if (/ism fa|doer noun|فاعل/.test(note)) return 'active participle';
    if (/ism maf|passive participle|مفعول/.test(note)) return 'passive participle';
    return 'other';
  }

  const ATTACHED_PRONOUNS = [
    { suffix: 'كما', label: 'you two (dual)' }, { suffix: 'هما', label: 'them two (dual)' },
    { suffix: 'كم', label: 'you all (masculine/mixed)' }, { suffix: 'كن', label: 'you all (feminine)' },
    { suffix: 'هم', label: 'them (masculine/mixed)' }, { suffix: 'هن', label: 'them (feminine)' },
    { suffix: 'نا', label: 'us / our' }, { suffix: 'ني', label: 'me' },
    { suffix: 'ها', label: 'her / it / its' }, { suffix: 'ه', label: 'him / it / his' },
    { suffix: 'ك', label: 'you (masculine)' }, { suffix: 'ي', label: 'me / my' }
  ];

  function findAttachedPronoun(rawWord, entries) {
    // Preserve ة here so a feminine ending is not mistaken for the pronoun ه.
    const normalised = String(rawWord || '').normalize('NFC')
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي')
      .replace(/[،؛:,.!?؟()\[\]{}«»"“”'’ـ]/g, '').replace(/\s+/g, '');
    for (const item of ATTACHED_PRONOUNS) {
      if (!normalised.endsWith(item.suffix)) continue;
      const stem = normalised.slice(0, -item.suffix.length);
      if (stem.length < 3) continue;
      const baseKey = vocabKey(stem);
      const baseEntry = entries.find(entry => vocabKey(entry.word) === baseKey);
      if (baseEntry) return { ...item, stem, baseEntry };
    }
    return null;
  }

  function makeElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  // Arabic conjunctions may be attached to a word without spaces.
  // Try the exact OCR form first, then a conservative conjunction-stripped form.
  function exactArabicKey(value) {
    return String(value || '').normalize('NFC')
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
      .replace(/[،؛:,.!?؟()\[\]{}«»"“”'’ـ]/g, '')
      .replace(/\s+/g, '').trim();
  }

  function vocabLookupKeys(word) {
    const raw = exactArabicKey(word);
    const keys = [raw];
    // Remove a conjunction/preposition only as a second, explicitly approximate candidate.
    for (const prefix of ['و', 'ف', 'ب', 'ك', 'ل']) {
      if (raw.startsWith(prefix) && raw.length > prefix.length + 2) {
        const candidate = raw.slice(prefix.length);
        if (candidate && !keys.includes(candidate)) keys.push(candidate);
      }
    }
    return keys;
  }

  function findLocalVocabMatch(rawWord, entries) {
    const exactKeys = vocabLookupKeys(rawWord);
    for (let i = 0; i < exactKeys.length; i++) {
      const match = entries.find(item => exactArabicKey(item.word) === exactKeys[i]);
      if (match) return { entry: match, approximate: i > 0 };
    }

    // Fall back to hamza/article/orthographic normalisation only when it produces one unique entry.
    const looseKeys = new Set(exactKeys.map(key => normaliseArabic(key)));
    const looseMatches = entries.filter(item => looseKeys.has(vocabKey(item.word)));
    if (looseMatches.length === 1) return { entry: looseMatches[0], approximate: true };
    return null;
  }

    function wiktionaryCandidates(rawWord) {
    const raw = String(rawWord || '').normalize('NFC')
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
      .replace(/[،؛:,.!?؟()\[\]{}«»"“”'’ـ]/g, '').replace(/\s+/g, '');
    const candidates = [];
    const add = value => {
      const term = String(value || '').trim();
      if (term.length > 1 && !candidates.includes(term)) candidates.push(term);
    };
    const prefixes = ['و', 'ف', 'ب', 'ك', 'ل'];
    const pronouns = ['كما', 'هما', 'كم', 'كن', 'هم', 'هن', 'نا', 'ني', 'ها', 'ه', 'ك', 'ي'];
    const addArticleVariants = stem => {
      add(stem);
      if (stem.startsWith('ال') && stem.length > 4) add(stem.slice(2));
    };
    // Exact OCR form always wins. Then peel one proclitic at a time and
    // optionally the definite article; never infer a triliteral root here.
    addArticleVariants(raw);
    for (const prefix of prefixes) {
      if (!raw.startsWith(prefix) || raw.length <= prefix.length + 2) continue;
      const stem = raw.slice(prefix.length);
      addArticleVariants(stem);
    }
    // Attached object/possessive pronouns are removed only as a lower-ranked
    // candidate. Preserve ة so feminine nouns are not mistaken for ـه.
    const current = candidates.slice();
    for (const candidate of current) {
      for (const suffix of pronouns) {
        if (!candidate.endsWith(suffix)) continue;
        const stem = candidate.slice(0, -suffix.length);
        if (stem.length < 3) continue;
        addArticleVariants(stem);
      }
    }
    return candidates.slice(0, 10);
  }

  function wiktionaryPlainText(html) {
    const documentFragment = new DOMParser().parseFromString(String(html || ''), 'text/html');
    documentFragment.querySelectorAll('script, style, sup, .mw-editsection').forEach(node => node.remove());
    return (documentFragment.body.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function isMorphologyOnlyDefinition(definition) {
    const value = String(definition || '').trim().toLowerCase();
    return /^(?:(?:the )?(?:first|second|third)[ -]person\b|(?:past|present|future|imperative|jussive|subjunctive|plural|dual|feminine|masculine|active participle|passive participle|verbal noun|broken plural|sound plural|alternative form|alternative spelling|inflection|conjugation)\b.*\bof\b|form of\b|inflection of\b|conjugation of\b|verbal noun of\b|participle of\b|plural of\b|feminine of\b|masculine of\b|dual of\b|past tense of\b|present tense of\b|imperative of\b|jussive of\b|subjunctive of\b)/i.test(value);
  }

  function splitWiktionaryDefinitions(groups) {
    const definitions = [], formNotes = [], seen = new Set();
    for (const group of groups) {
      for (const item of (group.definitions || [])) {
        const definition = wiktionaryPlainText(item.definition);
        if (!definition) continue;
        const record = { partOfSpeech: group.partOfSpeech || 'Arabic', definition };
        const key = (record.partOfSpeech + '|' + definition).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        if (isMorphologyOnlyDefinition(definition)) formNotes.push(record);
        else definitions.push(record);
      }
    }
    return { definitions: definitions.slice(0, 8), formNotes: formNotes.slice(0, 8) };
  }

  function normaliseCachedWiktionary(cached) {
    if (!cached || cached.notFound) return cached;
    const legacyDefinitions = Array.isArray(cached.definitions) ? cached.definitions : [];
    const split = splitWiktionaryDefinitions(legacyDefinitions.map(item => ({
      partOfSpeech: item.partOfSpeech,
      definitions: [{ definition: item.definition }]
    })));
    return { ...cached, ...split };
  }

  async function fetchWiktionaryDefinition(term) {
    const cacheKey = 'wiktionary:' + term;
    const cached = await dbRequest(LOOKUP_CACHE, 'readonly', 'get', cacheKey);
    const negativeCacheFresh = cached && cached.notFound &&
      Date.now() - cached.cachedAt < 1000 * 60 * 60 * 24 * 14;
    if (cached && !cached.notFound) return normaliseCachedWiktionary(cached);
    if (negativeCacheFresh) return null;

    const url = 'https://en.wiktionary.org/api/rest_v1/page/definition/' + encodeURIComponent(term);
    const response = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      headers: { 'Accept': 'application/json' }
    });
    if (response.status === 404) {
      await dbRequest(LOOKUP_CACHE, 'readwrite', 'put', {
        key: cacheKey, term, notFound: true, cachedAt: Date.now()
      });
      return null;
    }
    if (!response.ok) throw new Error(response.status === 429
      ? 'The dictionary is temporarily busy. Try again shortly.'
      : 'The online dictionary is temporarily unavailable.');

    const payload = await response.json();
    const groups = Array.isArray(payload.ar) ? payload.ar
      : Array.isArray(payload.arb) ? payload.arb
      : Object.values(payload).flat().filter(group => group && group.language === 'Arabic');
    const split = splitWiktionaryDefinitions(groups);
    if (!split.definitions.length && !split.formNotes.length) {
      await dbRequest(LOOKUP_CACHE, 'readwrite', 'put', {
        key: cacheKey, term, notFound: true, cachedAt: Date.now()
      });
      return null;
    }
    const result = {
      key: cacheKey, term, ...split,
      pageUrl: 'https://en.wiktionary.org/wiki/' + encodeURIComponent(term),
      cachedAt: Date.now(), source: 'Wiktionary (machine-extracted)'
    };
    // Positive results stay on this device until the user clears browser data.
    await dbRequest(LOOKUP_CACHE, 'readwrite', 'put', result);
    return result;
  }

  async function lookupWiktionary(rawWord) {
    let morphologyOnly = null;
    for (const term of wiktionaryCandidates(rawWord)) {
      const result = await fetchWiktionaryDefinition(term);
      if (!result) continue;
      if (result.definitions && result.definitions.length) return result;
      if (result.formNotes && result.formNotes.length && !morphologyOnly) morphologyOnly = result;
    }
    return morphologyOnly;
  }

  function starterEntries() {
    return fetch('data/starter-vocab.json', { cache: 'no-store' }).then(response => {
      if (!response.ok) throw new Error('Could not load starter glossary.');
      return response.json();
    });
  }

  async function seedVocab() {
    const existing = await dbRequest(VOCAB, 'readonly', 'getAll');
    const knownKeys = new Set((existing || []).map(item => item.key));
    try {
      const data = await starterEntries();
      for (const entry of data.entries || []) {
        const word = entry.word || entry.arabic || '';
        const key = vocabKey(word);
        if (!key || knownKeys.has(key)) continue;
        await dbRequest(VOCAB, 'readwrite', 'put', {
          key, word, translation: entry.translation || entry.meaning || '',
          root: entry.root || '', type: entry.type || '', note: entry.note || '',
          source: entry.source || 'Starter glossary', updatedAt: Date.now()
        });
        knownKeys.add(key);
      }
    } catch (error) { console.warn('Starter glossary was not loaded:', error); }
  }

  async function loadVocab() {
    const stored = (await dbRequest(VOCAB, 'readonly', 'getAll')) || [];
    const canonical = new Map();
    for (const entry of stored) {
      const key = vocabKey(entry.word);
      if (!key) continue;
      const candidate = { ...entry, key };
      const current = canonical.get(key);
      if (!current || (candidate.updatedAt || 0) > (current.updatedAt || 0)) canonical.set(key, candidate);
    }
    // Migrate keys created by older normalisation (which incorrectly removed
    // articles and merged ة/ه). Keep the newest record if old keys collide.
    const needsMigration = stored.length !== canonical.size ||
      stored.some(entry => entry.key !== vocabKey(entry.word));
    if (needsMigration) {
      const db = await openDatabase();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(VOCAB, 'readwrite');
        const store = tx.objectStore(VOCAB);
        stored.forEach(entry => store.delete(entry.key));
        canonical.forEach(entry => store.put(entry));
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error || new Error('Could not update vocabulary index.'));
        tx.onabort = () => reject(tx.error || new Error('Vocabulary index update was cancelled.'));
      });
    }
    state.vocabCache = [...canonical.values()];
    state.vocabCache.sort((a, b) => a.word.localeCompare(b.word, 'ar'));
    return state.vocabCache;
  }

  async function saveVocab(entry) {
    const word = String(entry.word || '').trim(), key = vocabKey(word);
    if (!key) throw new Error('Enter an Arabic word first.');
    if (!String(entry.translation || '').trim()) throw new Error('Enter an English meaning first.');
    const existing = await dbRequest(VOCAB, 'readonly', 'get', key);
    const record = {
      key, word, translation: String(entry.translation).trim(), root: String(entry.root || '').trim(),
      type: String(entry.type || '').trim(), note: String(entry.note || '').trim(),
      source: entry.source || existing?.source || 'Personal glossary', updatedAt: Date.now()
    };
    await dbRequest(VOCAB, 'readwrite', 'put', record);
    await loadVocab();
    return record;
  }

  async function removeVocab(key) {
    await dbRequest(VOCAB, 'readwrite', 'delete', key);
    await loadVocab();
  }

  async function bulkImportVocab(list, sourceName) {
    const existing = await dbRequest(VOCAB, 'readonly', 'getAll');
    const existingByKey = new Map(existing.map(item => [item.key, item]));
    const seen = new Set(existingByKey.keys());
    const db = await openDatabase();
    let added = 0, replacedStarter = 0, skipped = 0;
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(VOCAB, 'readwrite'), store = transaction.objectStore(VOCAB);
      for (const item of list) {
        const word = String(item.word || item.arabic || item.a || '').trim();
        const translation = String(item.translation || item.meaning || item.en || item.e || '').trim();
        const key = vocabKey(word);
        if (!key || !translation) { skipped++; continue; }
        const existingEntry = existingByKey.get(key);
        if (seen.has(key) && !['Starter Arabic glossary', 'Starter Seerah glossary'].includes(existingEntry?.source)) { skipped++; continue; }
        seen.add(key);
        store.put({ key, word, translation, root: String(item.root || item.r || '').trim(),
          type: String(item.type || item.t || '').trim(), note: String(item.note || item.n || '').trim(),
          sourceId: String(item.sourceId || item.c || ''), source: sourceName, updatedAt: Date.now() });
        if (existingEntry) replacedStarter++; else added++;
      }
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error || new Error('Vocabulary import failed.'));
      transaction.onabort = () => reject(transaction.error || new Error('Vocabulary import was cancelled.'));
    });
    await loadVocab();
    return { added, replacedStarter, skipped };
  }

  function formatSize(bytes) {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  async function addPdfFiles(files) {
    let added = 0;
    for (const file of [...files]) {
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { notify(`${file.name}: this is not a PDF.`); continue; }
      if (file.size < 8 || file.size > 350 * 1024 * 1024) { notify(`${file.name}: file size must be under 350 MB.`); continue; }
      const signature = new TextDecoder().decode(await file.slice(0, 5).arrayBuffer());
      if (signature !== '%PDF-') { notify(`${file.name}: PDF signature not recognised.`); continue; }
      const record = { id: `book-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        name: file.name, title: file.name.replace(/\.pdf$/i, ''), size: file.size,
        addedAt: Date.now(), lastPage: 1, blob: file };
      try { await dbRequest(BOOKS, 'readwrite', 'put', record); added++; }
      catch (error) { console.error(error); notify(`${file.name}: browser storage is full or unavailable.`); }
    }
    await renderLibrary();
    if (added) notify(`${added} PDF${added === 1 ? '' : 's'} added to your local library.`);
  }

  async function renderLibrary() {
    const books = (await dbRequest(BOOKS, 'readonly', 'getAll')) || [];
    books.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    $('#bookCount').textContent = `${books.length} book${books.length === 1 ? '' : 's'}`;
    $('#emptyState').hidden = books.length > 0;
    $('#bookGrid').replaceChildren();
    for (const book of books) {
      const card = document.createElement('button');
      card.className = 'book-card'; card.type = 'button';
      card.addEventListener('click', () => openBook(book.id));
      const cover = document.createElement('div'); cover.className = 'book-cover';
      const glyph = document.createElement('span'); glyph.className = 'cover-glyph'; glyph.textContent = 'ك';
      const tag = document.createElement('span'); tag.className = 'cover-tag'; tag.textContent = 'PDF BOOK';
      cover.append(glyph, tag);
      const title = document.createElement('div'); title.className = 'book-name'; title.textContent = book.title;
      const meta = document.createElement('div'); meta.className = 'book-meta';
      meta.textContent = `${formatSize(book.size)} · Last read page ${book.lastPage || 1}`;
      const progress = document.createElement('div'); progress.className = 'book-progress';
      const bar = document.createElement('span'); bar.style.width = `${Math.max(0, Math.min(100, book.progress || 0))}%`;
      progress.append(bar); card.append(cover, title, meta, progress); $('#bookGrid').append(card);
    }
  }

  function showView(name) {
    if (!['library', 'dictionary', 'about'].includes(name)) return;
    document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.id === `${name}View`));
    document.querySelectorAll('.nav-btn').forEach(button => button.classList.toggle('active', button.dataset.view === name));
    $('#reader').classList.add('hidden'); $('.shell').classList.remove('hidden');
    if (name === 'dictionary') renderDictionary();
  }

  async function loadPdfJs() {
    if (window.pdfjsLib) return window.pdfjsLib;
    if (state.pdfjsPromise) return state.pdfjsPromise;
    state.pdfjsPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script'); script.src = PDFJS_URL; script.async = true;
      script.onload = () => window.pdfjsLib ? resolve(window.pdfjsLib) : reject(new Error('PDF.js loaded without its API.'));
      script.onerror = () => reject(new Error('Could not load PDF.js. Check your internet connection.'));
      document.head.append(script);
    }).catch(error => { state.pdfjsPromise = null; throw error; });
    return state.pdfjsPromise;
  }

  async function loadTesseract() {
    if (window.Tesseract) return window.Tesseract;
    if (state.tesseractPromise) return state.tesseractPromise;
    state.tesseractPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script'); script.src = TESSERACT_URL; script.async = true;
      script.onload = () => window.Tesseract ? resolve(window.Tesseract) : reject(new Error('Tesseract.js loaded without its API.'));
      script.onerror = () => reject(new Error('Could not load Tesseract.js.'));
      document.head.append(script);
    }).catch(error => { state.tesseractPromise = null; throw error; });
    return state.tesseractPromise;
  }

  async function getOcrWorker() {
    const Tesseract = await loadTesseract();
    if (!state.ocrWorkerPromise) {
      state.ocrWorkerPromise = Tesseract.createWorker('ara', 1, {
        workerPath: TESSERACT_WORKER_URL, langPath: ARABIC_LANG_URL, corePath: TESSERACT_CORE_URL,
        logger: event => {
          if (state.activeOcrProgressRun !== state.ocrRun) return;
          if (event.status === 'recognizing text') $('#readerStatus').textContent = `Recognising Arabic words… ${Math.round((event.progress || 0) * 100)}%`;
        }
      }).catch(error => { state.ocrWorkerPromise = null; throw error; });
    }
    return state.ocrWorkerPromise;
  }

  function closeReaderState() {
    state.ocrRun++;
    if (state.renderTask) { try { state.renderTask.cancel(); } catch (_) {} state.renderTask = null; }
    if (state.pdfDocument) { state.pdfDocument.destroy().catch(() => {}); state.pdfDocument = null; }
    state.activeBook = null; state.canvas = null;
  }

  async function openBook(id) {
    const book = await dbRequest(BOOKS, 'readonly', 'get', id);
    if (!book || !book.blob) { notify('This PDF is missing from local storage.'); await renderLibrary(); return; }
    closeReaderState(); state.activeBook = book; state.page = Math.max(1, Number(book.lastPage) || 1); state.zoom = 1; state.ocrEnabled = false;
    $('.shell').classList.add('hidden'); $('#reader').classList.remove('hidden');
    $('#readerTitle').textContent = book.title; $('#readerMeta').textContent = `${formatSize(book.size)} · Stored on this device`;
    $('#ocrButton').textContent = 'Recognise Arabic words'; $('#ocrButton').classList.remove('active');
    $('#pageMount .ocr-layer')?.remove();
    $('#wordPanel').innerHTML = '<div class="word-panel-empty"><span>✧</span><b>Word lookup</b><p>Tap an OCR-recognised Arabic word on the page to see its meaning, root, and saved vocabulary.</p></div>';
    $('#readerStatus').textContent = 'Loading PDF…';
    try {
      const pdfjs = await loadPdfJs(); pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
      state.pdfDocument = await pdfjs.getDocument({ data: await book.blob.arrayBuffer() }).promise;
      $('#readerMeta').textContent = `${state.pdfDocument.numPages} pages · ${formatSize(book.size)} · Stored locally`;
      $('#pageInput').max = String(state.pdfDocument.numPages); state.page = Math.min(state.page, state.pdfDocument.numPages);
      await renderPage();
    } catch (error) { console.error('Could not open PDF:', error); $('#readerStatus').textContent = 'Could not open this PDF. It may be encrypted or damaged.'; notify('PDF could not be opened.'); }
  }

  async function saveProgress() {
    if (!state.activeBook) return;
    const book = { ...state.activeBook, lastPage: state.page };
    book.progress = state.pdfDocument ? Math.round((state.page / state.pdfDocument.numPages) * 100) : 0;
    state.activeBook = book; await dbRequest(BOOKS, 'readwrite', 'put', book);
  }

  async function renderPage() {
    if (!state.pdfDocument) return;
    state.ocrRun++;
    if (state.renderTask) { try { state.renderTask.cancel(); } catch (_) {} state.renderTask = null; }
    const pageNumber = state.page, page = await state.pdfDocument.getPage(pageNumber);
    const viewportElement = $('#pageViewport'), natural = page.getViewport({ scale: 1 });
    const available = Math.max(240, viewportElement.clientWidth - 50), fitScale = available / natural.width;
    const scale = fitScale * state.zoom, viewport = page.getViewport({ scale });
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d', { alpha: false });
    canvas.width = Math.ceil(viewport.width * ratio); canvas.height = Math.ceil(viewport.height * ratio);
    canvas.style.width = `${viewport.width}px`; canvas.style.height = `${viewport.height}px`;
    const mount = $('#pageMount'); mount.style.width = `${viewport.width}px`; mount.style.height = `${viewport.height}px`;
    mount.replaceChildren(canvas); state.canvas = canvas;
    state.renderTask = page.render({ canvasContext: context, viewport, transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0] });
    try { await state.renderTask.promise; }
    catch (error) { if (error?.name === 'RenderingCancelledException') return; throw error; }
    $('#pageInput').value = String(pageNumber); $('#pageInput').max = String(state.pdfDocument.numPages);
    $('#pageTotal').textContent = `/ ${state.pdfDocument.numPages}`;
    $('#prevPage').disabled = pageNumber <= 1; $('#nextPage').disabled = pageNumber >= state.pdfDocument.numPages;
    $('#zoomLabel').textContent = state.zoom === 1 ? 'Fit width' : `${Math.round(state.zoom * 100)}%`;
    $('#readerStatus').textContent = `${state.activeBook.title} · Page ${pageNumber} of ${state.pdfDocument.numPages}`;
    await saveProgress(); if (state.ocrEnabled) runOcrForCurrentPage();
  }

  async function goToPage(page) {
    if (!state.pdfDocument) return;
    state.page = Math.max(1, Math.min(state.pdfDocument.numPages, Number(page) || 1));
    await renderPage();
  }

  function groupOcrWordsIntoLines(words) {
    const ordered = [...words].sort((a, b) => {
      const ay = (a.bbox.y0 + a.bbox.y1) / 2, by = (b.bbox.y0 + b.bbox.y1) / 2;
      return ay - by || b.bbox.x1 - a.bbox.x1;
    });
    const lines = [];
    for (const word of ordered) {
      const box = word.bbox, centre = (box.y0 + box.y1) / 2, height = Math.max(1, box.y1 - box.y0);
      let match = null, bestDistance = Infinity;
      for (const line of lines) {
        const overlap = Math.max(0, Math.min(line.bottom, box.y1) - Math.max(line.top, box.y0));
        const minHeight = Math.max(1, Math.min(line.bottom - line.top, height));
        const overlapRatio = overlap / minHeight;
        const distance = Math.abs(line.centre - centre);
        if (overlapRatio >= .32 || distance <= Math.max(5, minHeight * .28)) {
          if (distance < bestDistance) { match = line; bestDistance = distance; }
        }
      }
      if (!match) {
        lines.push({ words: [word], top: box.y0, bottom: box.y1, centre, heights: [height] });
      } else {
        match.words.push(word);
        match.top = Math.min(match.top, box.y0);
        match.bottom = Math.max(match.bottom, box.y1);
        match.heights.push(height);
        match.centre = match.words.reduce((sum, item) =>
          sum + (item.bbox.y0 + item.bbox.y1) / 2, 0) / match.words.length;
      }
    }
    lines.sort((a, b) => a.centre - b.centre);
    for (const line of lines) {
      // Arabic reading order is right to left.
      line.words.sort((a, b) => b.bbox.x1 - a.bbox.x1);
      line.text = line.words.map(item => String(item.text || '').trim()).filter(Boolean).join(' ');
    }
    return lines;
  }

  function contextForOcrWord(word, lines) {
    const index = lines.findIndex(line => line.words.includes(word));
    if (index < 0) return null;
    const gaps = lines.slice(1).map((line, i) => line.centre - lines[i].centre).filter(value => value > 0).sort((a, b) => a - b);
    const medianGap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 30;
    const heights = lines.map(line => line.bottom - line.top).sort((a, b) => a - b);
    const medianHeight = heights.length ? heights[Math.floor(heights.length / 2)] : 18;
    const paragraphBreak = Math.max(medianGap * 1.65, medianHeight * 2.15, 22);
    let start = index, end = index;
    while (start > 0 && lines[start].centre - lines[start - 1].centre <= paragraphBreak) start--;
    while (end < lines.length - 1 && lines[end + 1].centre - lines[end].centre <= paragraphBreak) end++;
    // Keep the selected line plus up to three nearby lines either side in the panel.
    const excerptStart = Math.max(start, index - 3);
    const excerptEnd = Math.min(end, index + 3);
    const excerpt = lines.slice(excerptStart, excerptEnd + 1).map(line => line.text).filter(Boolean).join('\n');
    // Keep a compact phrase around the tapped word for display/copy.
    // The full OCR line and nearby excerpt remain available to contextual analysis.
    const selectedWordIndex = lines[index].words.indexOf(word);
    const phraseRadius = 2;
    const phraseStart = Math.max(0, selectedWordIndex - phraseRadius);
    const phraseEnd = Math.min(lines[index].words.length, selectedWordIndex + phraseRadius + 1);
    const phrase = selectedWordIndex >= 0
      ? lines[index].words.slice(phraseStart, phraseEnd)
          .map(item => String(item.text || '').trim()).filter(Boolean).join(' ')
      : lines[index].text;

    return {
      phrase,
      line: lines[index].text,
      excerpt,
      bookTitle: state.activeBook?.title || state.activeBook?.name || 'Current book',
      page: state.page,
      lineNumber: index + 1
    };
  }

  function normaliseContext(value) {
    return String(value || '').normalize('NFC')
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
      .replace(/[،؛:,.!?؟()\[\]{}«»"“”'’ـ]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  async function saveContextMeaning(rawWord, translation, context, source = 'User-verified contextual meaning') {
    const word = String(rawWord || '').trim();
    const meaning = String(translation || '').trim();
    const excerpt = String(context?.excerpt || context?.line || '').trim();
    if (!word || !meaning || !excerpt) throw new Error('A word, contextual meaning and page context are required.');
    const wordKey = vocabKey(word);
    const all = (await dbRequest(CONTEXT_MEANINGS, 'readonly', 'getAll')) || [];
    const contextKey = normaliseContext(excerpt);
    const existing = all.find(item => item.wordKey === wordKey && normaliseContext(item.context) === contextKey);
    const record = {
      id: existing?.id || ('context-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9)),
      wordKey, word, translation: meaning, context: excerpt,
      line: String(context?.line || '').trim(),
      bookTitle: String(context?.bookTitle || state.activeBook?.title || 'Current book'),
      page: Number(context?.page || state.page) || 1,
      source, updatedAt: Date.now()
    };
    await dbRequest(CONTEXT_MEANINGS, 'readwrite', 'put', record);
    return record;
  }

  function appendPageContext(panel, context) {
    if (!context?.excerpt) return;
    const card = makeElement('section', 'lookup-context-card');
    card.append(makeElement('div', 'lookup-context-heading', 'BOOK CONTEXT · PAGE ' + (context.page || state.page)));
    const line = makeElement('p', 'lookup-context-line', context.phrase || context.line || context.excerpt);
    line.dir = 'rtl'; line.lang = 'ar';
    card.append(line);
    if (context.excerpt !== context.line) {
      const details = makeElement('details', 'lookup-context-details');
      details.append(makeElement('summary', '', 'Nearby lines from this page'));
      const excerpt = makeElement('p', 'lookup-context-excerpt', context.excerpt);
      excerpt.dir = 'rtl'; excerpt.lang = 'ar';
      details.append(excerpt);
      card.append(details);
    }
    card.append(makeElement('p', 'lookup-context-warning', 'Extracted from OCR. Check the Arabic text against the page.'));
    const copy = makeElement('button', 'button outline context-copy-button', 'Copy phrase');
    copy.addEventListener('click', async () => {
      try {
        // Copy only the compact phrase displayed above. The wider OCR line and
        // paragraph remain available separately for contextual meaning analysis.
        const text = String(card.querySelector('.lookup-context-line')?.textContent || '').trim();
        if (!text) throw new Error('There is no recognised phrase to copy.');
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable in this browser.');
        await navigator.clipboard.writeText(text);
        notify('Displayed phrase copied.');
      } catch (error) { notify(error.message || 'Could not copy the phrase.'); }
    });
    card.append(copy);
    panel.append(card);
  }

  function appendContextUseButton(parent, rawWord, translation, context, source, node) {
    if (!context?.excerpt) return;
    const button = makeElement('button', 'button outline context-use-button', 'Use this meaning for this passage');
    button.addEventListener('click', async () => {
      try {
        await saveContextMeaning(rawWord, translation, context, source);
        notify('Contextual meaning saved on this device.');
        if (node?.isConnected) await lookupWord(rawWord, node, context);
      } catch (error) { notify(error.message || 'Could not save this contextual meaning.'); }
    });
    parent.append(button);
  }

  async function appendSavedContextMeanings(panel, rawWord, context, node) {
    if (!context?.excerpt) return null;
    const key = vocabKey(rawWord);
    const all = (await dbRequest(CONTEXT_MEANINGS, 'readonly', 'getAll')) || [];
    const records = all.filter(item => item.wordKey === key).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const currentContext = normaliseContext(context.excerpt);
    const matching = records.find(item => normaliseContext(item.context) === currentContext) || null;
    if (matching) {
      panel.append(makeElement('div', 'lookup-section-kicker', 'MEANING SAVED FOR THIS PASSAGE'));
      panel.append(makeElement('div', 'lookup-meaning lookup-meaning-primary', matching.translation));
      panel.append(makeElement('p', 'lookup-source-line',
        'Your contextual glossary · ' + (matching.bookTitle || 'Saved passage') + ' · page ' + (matching.page || '—')));
    }
    const earlier = records.filter(item => normaliseContext(item.context) !== currentContext).slice(0, 6);
    if (earlier.length) {
      const nodes = earlier.map(item => {
        const wrap = makeElement('article', 'context-history-item');
        wrap.append(makeElement('div', 'context-history-meaning', item.translation));
        const excerpt = makeElement('p', 'context-history-excerpt', item.context);
        excerpt.dir = 'rtl'; excerpt.lang = 'ar';
        wrap.append(excerpt);
        wrap.append(makeElement('p', 'lookup-source-line',
          (item.bookTitle || 'Another book') + ' · page ' + (item.page || '—')));
        appendContextUseButton(wrap, rawWord, item.translation, context, 'Reused from saved context', node);
        return wrap;
      });
      appendDisclosure(panel, 'Earlier contexts for this word (' + earlier.length + ')', nodes);
    }
    return matching;
  }

  function appendContextMeaningEditor(panel, rawWord, context, node) {
    if (!context?.excerpt) return;
    const details = makeElement('details', 'lookup-context-editor');
    details.append(makeElement('summary', '', 'Add or correct the meaning for this context'));
    const body = makeElement('div', 'lookup-context-editor-body');
    const input = makeElement('input', 'context-meaning-input');
    input.type = 'text';
    input.placeholder = 'Meaning in this passage, e.g. compiling a book';
    input.setAttribute('aria-label', 'Meaning in this passage');
    const save = makeElement('button', 'button accent context-save-button', 'Save contextual meaning');
    save.addEventListener('click', async () => {
      try {
        await saveContextMeaning(rawWord, input.value, context);
        notify('Contextual meaning saved on this device.');
        if (node?.isConnected) await lookupWord(rawWord, node, context);
      } catch (error) { notify(error.message || 'Enter a meaning first.'); }
    });
    body.append(input, save);
    details.append(body);
    panel.append(details);
  }

  async function runOcrForCurrentPage() {
    if (!state.ocrEnabled || !state.canvas || !state.activeBook || !state.pdfDocument) return;
    const run = ++state.ocrRun; state.activeOcrProgressRun = run;
    $('#readerStatus').textContent = 'Preparing Arabic recognition…';
    try {
      const worker = await getOcrWorker();
      if (run !== state.ocrRun || !state.canvas) return;
      const canvas = state.canvas;
      const result = await worker.recognize(canvas);
      if (run !== state.ocrRun || canvas !== state.canvas) return;
      const words = (result.data.words || []).filter(word => /[\u0600-\u06FF]/.test(word.text || '') && word.bbox);
      const ocrLines = groupOcrWordsIntoLines(words);
      const layer = document.createElement('div'); layer.className = 'ocr-layer';
      const rect = canvas.getBoundingClientRect();
      const sx = canvas.clientWidth / canvas.width, sy = canvas.clientHeight / canvas.height;
      for (const item of words) {
        const node = document.createElement('button'); node.type = 'button'; node.className = 'ocr-word';
        node.textContent = item.text;
        const x = item.bbox.x0 * sx, y = item.bbox.y0 * sy, width = (item.bbox.x1 - item.bbox.x0) * sx, height = (item.bbox.y1 - item.bbox.y0) * sy;
        node.style.left = `${x}px`; node.style.top = `${y}px`; node.style.width = `${Math.max(9, width)}px`;
        node.style.height = `${Math.max(10, height)}px`; node.style.fontSize = `${Math.max(9, Math.min(22, height * .8))}px`;
        const context = contextForOcrWord(item, ocrLines);
        node.addEventListener('click', () => lookupWord(item.text, node, context)); layer.append(node);
      }
      $('#pageMount').append(layer);
      $('#readerStatus').textContent = `Recognised ${words.length} Arabic word regions on this page. Tap a word to look it up.`;
    } catch (error) { console.error('Arabic OCR failed:', error); $('#readerStatus').textContent = 'Arabic OCR could not start. Check your connection and try again.'; notify('Arabic recognition failed.'); }
  }

  function appendQuickTranslation(panel, rawWord, context, node) {
    const section = makeElement('section', 'quick-translation-section');
    section.append(makeElement('div', 'lookup-section-kicker', 'QUICK TRANSLATION · GOOGLE'));
    const result = makeElement('p', 'quick-translation-result', 'Tap below for an instant machine translation.');
    const button = makeElement('button', 'button outline morphology-action quick-translation-button', 'Translate word');
    button.addEventListener('click', async () => {
      if (!node?.isConnected || !node.classList.contains('selected')) return;
      button.disabled = true;
      button.textContent = 'Translating…';
      result.textContent = 'Requesting translation…';
      try {
        const endpoint = getNassAiEndpoint();
        if (!endpoint) throw new Error('The Nass Worker is not connected yet.');
        const response = await fetch(endpoint + '/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ word: rawWord, context: String(context?.line || '').slice(0, 500) })
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Translation service unavailable.');
        if (!node.isConnected || !node.classList.contains('selected')) return;
        result.textContent = payload.translatedText;
        const note = makeElement('p', 'lookup-source-line', payload.note || 'Machine translation; check the meaning against the passage.');
        section.append(note);
        button.textContent = 'Translate again';
      } catch (error) {
        result.textContent = error.message || 'Quick translation failed.';
        button.textContent = 'Try again';
      } finally {
        button.disabled = false;
      }
    });
    section.append(result, button);
    panel.append(section);
    return section;
  }

  function appendDisclosure(parent, title, contentNodes) {
    if (!contentNodes || !contentNodes.length) return null;
    const details = makeElement('details', 'lookup-disclosure');
    details.append(makeElement('summary', '', title));
    const body = makeElement('div', 'lookup-disclosure-body');
    contentNodes.forEach(node => body.append(node));
    details.append(body);
    parent.append(details);
    return details;
  }

  function appendGloss(parent, record, primary) {
    const item = makeElement('article', primary ? 'gloss-card primary-gloss' : 'gloss-card');
    item.append(makeElement('span', 'external-pos', record.partOfSpeech || 'Meaning'));
    item.append(makeElement('p', primary ? 'external-gloss primary-external-gloss' : 'external-gloss', record.definition));
    parent.append(item);
    return item;
  }

  function getNassAiEndpoint() {
    return String(window.NASS_CONFIG?.aiEndpoint || '').trim().replace(/\/+$/, '');
  }

  function makeContextAiCacheKey(rawWord, context) {
    return 'nass-context-ai:' + vocabKey(rawWord) + ':' + normaliseContext(context?.excerpt || '').slice(0, 420);
  }

  async function analyseWordInContext(rawWord, context, localEntry) {
    const key = makeContextAiCacheKey(rawWord, context);
    const cached = await dbRequest(CONTEXT_AI_CACHE, 'readonly', 'get', key);
    if (cached?.result && cached.result.status === 'ok') return { ...cached.result, cached: true };
    const endpoint = getNassAiEndpoint();
    if (!endpoint) return null;
    const localCandidates = [];
    const addLocalCandidate = entry => {
      if (!entry || !entry.word || !entry.translation) return;
      if (localCandidates.some(item => vocabKey(item.word) === vocabKey(entry.word))) return;
      localCandidates.push({
        word: entry.word,
        translation: String(entry.translation).slice(0, 220),
        root: entry.root || '',
        type: entry.type || '',
        note: String(entry.note || '').slice(0, 160)
      });
    };
    addLocalCandidate(localEntry);
    if (localEntry?.root) {
      const family = (state.vocabCache || [])
        .filter(entry => normaliseRoot(entry.root) === normaliseRoot(localEntry.root))
        .sort((a, b) => (a.word === localEntry.word ? -1 : b.word === localEntry.word ? 1 : 0));
      family.forEach(addLocalCandidate);
    }
    const response = await fetch(endpoint + '/meaning', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        word: rawWord,
        line: String(context?.line || ''),
        context: String(context?.excerpt || ''),
        bookTitle: String(context?.bookTitle || state.activeBook?.title || ''),
        page: Number(context?.page || state.page) || 1,
        localEntries: localCandidates.slice(0, 8),
        localEntry: localCandidates[0] || null
      })
    });
    let result;
    try { result = await response.json(); }
    catch (_) { throw new Error('The context service returned an unreadable response.'); }
    if (!response.ok) throw new Error(result.error || 'Context analysis is temporarily unavailable.');
    if (result.status === 'ok') {
      await dbRequest(CONTEXT_AI_CACHE, 'readwrite', 'put', { key, result, cachedAt: Date.now() });
    }
    return result;
  }

  function appendContextAiResult(panel, rawWord, context, result, node, localEntry) {
    panel.append(makeElement('div', 'lookup-section-kicker', 'MEANING IN THIS SENTENCE'));
    panel.append(makeElement('div', 'lookup-meaning lookup-meaning-primary ai-context-meaning',
      result.meaning || 'No contextual meaning was returned.'));
    if (result.explanation) panel.append(makeElement('p', 'ai-context-explanation', result.explanation));

    const analysisBits = [];
    if (result.lemma) analysisBits.push(makeElement('span', 'ai-analysis-chip', 'Lemma: ' + result.lemma));
    if (result.root) analysisBits.push(makeElement('span', 'ai-analysis-chip', 'Root: ' + result.root));
    if (result.partOfSpeech) analysisBits.push(makeElement('span', 'ai-analysis-chip', result.partOfSpeech));
    if (analysisBits.length) {
      const chips = makeElement('div', 'ai-analysis-chips');
      analysisBits.forEach(bit => chips.append(bit));
      panel.append(chips);
    }
    panel.append(makeElement('p', 'lookup-source-line',
      'AI-assisted sense selection · ' + (result.model || 'context model') +
      (result.cached ? ' · saved on this device' : '') +
      (result.certainty ? ' · model estimate: ' + result.certainty : '')));

    if (Array.isArray(result.dictionaryEvidence) && result.dictionaryEvidence.length) {
      const evidenceNodes = result.dictionaryEvidence.slice(0, 8).map(item => {
        const wrap = makeElement('article', 'ai-evidence-item');
        wrap.append(makeElement('b', '', (item.source || 'Dictionary') + (item.partOfSpeech ? ' · ' + item.partOfSpeech : '')));
        wrap.append(makeElement('p', '', item.definition || ''));
        return wrap;
      });
      appendDisclosure(panel, 'Dictionary evidence (' + evidenceNodes.length + ')', evidenceNodes);
    }
    if (Array.isArray(result.alternatives) && result.alternatives.length) {
      const alternatives = result.alternatives.slice(0, 4).map(item =>
        makeElement('p', 'lookup-note', (item.meaning || '') + (item.whyNot ? ' — ' + item.whyNot : '')));
      appendDisclosure(panel, 'Other possible senses', alternatives);
    }
    const sources = Array.isArray(result.sources) ? result.sources : [];
    for (const item of sources.slice(0, 3)) {
      if (!item.url) continue;
      const link = makeElement('a', 'dictionary-source-link', item.label || item.title || 'Dictionary source');
      link.href = item.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
      panel.append(link);
    }
    const classicalReference = makeElement('a', 'dictionary-source-link', 'Cross-check with classical lexicons (Arabic Almanac)');
    classicalReference.href = 'https://www.ejtaal.net/';
    classicalReference.target = '_blank';
    classicalReference.rel = 'noopener noreferrer';
    panel.append(classicalReference);
    panel.append(makeElement('p', 'ai-context-disclaimer',
      'The model ranks retrieved dictionary evidence; it can still be wrong. Check the definition against the page.'));
    const save = makeElement('button', 'button primary morphology-action', 'Save this contextual meaning');
    save.addEventListener('click', async () => {
      try {
        await saveContextMeaning(rawWord, result.meaning, context,
          'Nass context model · ' + (result.model || 'AI') + ' · ' + (sources[0]?.label || 'dictionary evidence'));
        notify('Contextual meaning saved on this device.');
        if (node?.isConnected) await lookupWord(rawWord, node, context);
      } catch (error) { notify(error.message || 'Could not save the meaning.'); }
    });
    panel.append(save);

    if (localEntry) {
      const general = makeElement('div', 'secondary-gloss');
      general.append(makeElement('span', 'external-pos', 'Your general glossary'));
      general.append(makeElement('p', 'external-gloss', localEntry.translation));
      if (localEntry.note) general.append(makeElement('p', 'lookup-note', localEntry.note));
      appendDisclosure(panel, 'General dictionary entry', [general]);
    }
    appendContextMeaningEditor(panel, rawWord, context, node);
  }

  async function lookupWord(rawWord, node, context = null) {
    context = context || node?._ocrContext || null;
    document.querySelectorAll('.ocr-word.selected').forEach(item => item.classList.remove('selected'));
    node.classList.add('selected');
    const entries = await loadVocab();
    const localMatch = findLocalVocabMatch(rawWord, entries);
    const found = localMatch?.entry || null;
    const panel = $('#wordPanel'); panel.replaceChildren();
    const word = makeElement('div', 'lookup-word', rawWord); word.dir = 'rtl'; panel.append(word);
    appendPageContext(panel, context);
    const contextMatch = await appendSavedContextMeanings(panel, rawWord, context, node);
    if (!node.isConnected || !node.classList.contains('selected')) return;
    const attached = findAttachedPronoun(rawWord, entries);

    if (context?.excerpt && !contextMatch) {
      const endpointConfigured = Boolean(getNassAiEndpoint());
      if (endpointConfigured) {
        const analysing = makeElement('p', 'lookup-state lookup-loading', 'Analysing the word form and checking dictionary senses against this passage…');
        panel.append(analysing);
        try {
          const analysis = await analyseWordInContext(rawWord, context, found);
          if (!node.isConnected || !node.classList.contains('selected')) return;
          analysing.remove();
          if (analysis?.status === 'ok' && analysis.meaning) {
            appendContextAiResult(panel, rawWord, context, analysis, node, found);
            return;
          }
          panel.append(makeElement('p', 'lookup-state ai-no-evidence',
            'The context model could not find enough dictionary evidence for a reliable meaning. Showing the ordinary dictionary entry below instead.'));
        } catch (error) {
          if (!node.isConnected || !node.classList.contains('selected')) return;
          analysing.remove();
          panel.append(makeElement('p', 'lookup-state ai-engine-error',
            'Context analysis is unavailable: ' + (error.message || 'service error') + '. Falling back to dictionary lookup.'));
        }
      } else if (!getNassAiEndpoint()) {
        panel.append(makeElement('p', 'lookup-state ai-engine-unconfigured',
          'Context AI is not connected yet. The reader is showing its dictionary fallback; the model service must be deployed before contextual analysis can run.'));
      }
    }

    if (found) {
      panel.append(makeElement('div', 'lookup-section-kicker', contextMatch ? 'GENERAL DICTIONARY MEANING' : 'MEANING'));
      panel.append(makeElement('div', 'lookup-meaning lookup-meaning-primary', found.translation));
      panel.append(makeElement('p', 'lookup-source-line',
        (localMatch.approximate ? 'Possible local spelling match · verify this form' : 'Local dictionary') +
        ' · ' + (found.source || 'Your saved vocabulary')));
      if (found.note) appendDisclosure(panel, 'Usage and grammar', [
        makeElement('p', 'lookup-note', found.note)
      ]);

      const extras = [];
      if (found.root) {
        const rootBlock = makeElement('div', 'morphology-card compact-morphology');
        rootBlock.append(makeElement('div', 'lookup-label', 'ROOT'));
        rootBlock.append(makeElement('div', 'lookup-root', found.root));
        const explore = makeElement('button', 'button outline morphology-action', 'Explore related words');
        explore.addEventListener('click', () => {
          showView('dictionary');
          showVocabTab('roots');
          $('#rootSearch').value = found.root;
          renderRoots(found.root);
        });
        rootBlock.append(explore);
        extras.push(rootBlock);

        const hasVerbFamily = entries.some(entry =>
          normaliseRoot(entry.root) === normaliseRoot(found.root) &&
          ['past','present','imperative','jussive','subjunctive'].includes(classifyMorphology(entry)));
        if (hasVerbFamily) {
          const verbButton = makeElement('button', 'button accent morphology-action', 'View verb forms');
          verbButton.addEventListener('click', () => {
            showView('dictionary');
            showVocabTab('verbs');
            $('#verbSearch').value = found.root;
            renderVerbRoots(found.root);
          });
          extras.push(verbButton);
        }
      }
      if (attached) {
        extras.push(makeElement('p', 'lookup-note',
          'Possible attached pronoun: ـ' + attached.suffix + ' (' + attached.label +
          '). Base match: ' + attached.baseEntry.word + ' — ' + attached.baseEntry.translation +
          '. Check the sentence; this is only a spelling-based suggestion.'));
      }
      if (extras.length) appendDisclosure(panel, 'Root and word structure', extras);
      appendContextMeaningEditor(panel, rawWord, context, node);
      const edit = makeElement('button', 'button outline morphology-action', 'Edit saved meaning');
      edit.addEventListener('click', () => openWordDialog(found));
      panel.append(edit);
      appendQuickTranslation(panel, rawWord, context, node);
      return;
    }

    appendQuickTranslation(panel, rawWord, context, node);
    const searching = makeElement('p', 'lookup-state lookup-loading', 'Searching the dictionary…');
    panel.append(searching);
    try {
      const external = await lookupWiktionary(rawWord);
      if (!node.isConnected || !node.classList.contains('selected')) return;
      searching.remove();

      if (external && external.definitions && external.definitions.length) {
        const candidates = wiktionaryCandidates(rawWord);
        const exactMatch = external.term === candidates[0];
        const primary = external.definitions[0];
        panel.append(makeElement('div', 'lookup-section-kicker', 'MEANING'));
        const primaryCard = appendGloss(panel, primary, true);
        appendContextUseButton(primaryCard, rawWord, primary.definition, context,
          'Wiktionary · ' + (primary.partOfSpeech || 'Arabic'), node);
        panel.append(makeElement('p', 'lookup-source-line',
          exactMatch
            ? 'Wiktionary · automatically extracted; check against the sentence'
            : 'Possible base-form match: ' + external.term + ' · verify before relying on it'));

        const other = external.definitions.slice(1);
        if (other.length) {
          const otherNodes = other.map(record => {
            const wrap = makeElement('div', 'secondary-gloss');
            wrap.append(makeElement('span', 'external-pos', record.partOfSpeech || 'Meaning'));
            wrap.append(makeElement('p', 'external-gloss', record.definition));
            appendContextUseButton(wrap, rawWord, record.definition, context,
              'Wiktionary · ' + (record.partOfSpeech || 'Arabic'), node);
            return wrap;
          });
          appendDisclosure(panel, 'Other meanings (' + other.length + ')', otherNodes);
        }
        if (external.formNotes && external.formNotes.length) {
          const formNodes = external.formNotes.map(record =>
            makeElement('p', 'lookup-note', record.partOfSpeech + ': ' + record.definition));
          appendDisclosure(panel, 'Grammar and word forms', formNodes);
        }

        const save = makeElement('button', 'button primary morphology-action', 'Save this meaning locally');
        save.addEventListener('click', async () => {
          try {
            await saveVocab({
              word: rawWord,
              translation: primary.definition,
              note: 'Source: Wiktionary contributors. Part of speech: ' +
                (primary.partOfSpeech || 'Arabic') +
                '. Machine-extracted; review against the sentence.',
              source: 'Wiktionary (CC BY-SA; unreviewed)'
            });
            notify('Meaning saved in your local vocabulary.');
            await lookupWord(rawWord, node, context);
          } catch (error) {
            notify(error.message || 'Could not save this definition.');
          }
        });
        panel.append(save);

        const source = makeElement('a', 'dictionary-source-link', 'Wiktionary source and licence');
        source.href = external.pageUrl;
        source.target = '_blank';
        source.rel = 'noopener noreferrer';
        panel.append(source);
      } else if (external && external.formNotes && external.formNotes.length) {
        panel.append(makeElement('p', 'lookup-state',
          'The dictionary only returned grammatical information for this form, not an English meaning. It has not been presented as the translation.'));
        const formNodes = external.formNotes.map(record =>
          makeElement('p', 'lookup-note', record.partOfSpeech + ': ' + record.definition));
        appendDisclosure(panel, 'Grammar information only', formNodes);
      } else {
        panel.append(makeElement('p', 'lookup-state',
          'No local or dictionary meaning was found for this spelling. OCR may have misread it. You can add a verified meaning yourself.'));
      }
    } catch (error) {
      if (!node.isConnected || !node.classList.contains('selected')) return;
      searching.textContent = error.message || 'Dictionary lookup failed.';
    }

    appendContextMeaningEditor(panel, rawWord, context, node);
    const add = makeElement('button', 'button outline morphology-action', 'Add a verified meaning');
    add.addEventListener('click', () => openWordDialog({ word: rawWord }));
    panel.append(add);
    const almanac = makeElement('a', 'dictionary-source-link', 'Check Hans Wehr / Lane in Arabic Almanac');
    almanac.href = 'https://www.ejtaal.net/';
    almanac.target = '_blank';
    almanac.rel = 'noopener noreferrer';
    panel.append(almanac);
  }

    async function renderDictionary() {
    const entries = await loadVocab();
    const query = ($('#dictSearch').value || '').trim().toLowerCase();
    const filtered = entries.filter(entry =>
      (entry.word + ' ' + entry.translation + ' ' + entry.root).toLowerCase().includes(query));
    const cachedLookups = (await dbRequest(LOOKUP_CACHE, 'readonly', 'getAll')) || [];
    const cachedCount = cachedLookups.filter(item => !item.notFound && item.definitions && item.definitions.length).length;
    const contextualMeanings = (await dbRequest(CONTEXT_MEANINGS, 'readonly', 'getAll')) || [];
    $('#dictStats').textContent = entries.length + ' saved words · ' + filtered.length +
      ' shown · ' + cachedCount + ' offline lookups · ' + contextualMeanings.length + ' contextual examples on this device';
    $('#exportLookups').disabled = cachedCount === 0;
    $('#dictRows').replaceChildren();
    $('#dictEmpty').style.display = filtered.length ? 'none' : 'block';
    for (const entry of filtered) {
      const row = document.createElement('tr');
      const cells = [entry.word, entry.translation, entry.root || '—', entry.source || 'Personal'];
      cells.forEach((value, index) => {
        const cell = document.createElement('td');
        cell.textContent = value;
        if (index === 0) { cell.className = 'arabic-cell'; cell.dir = 'rtl'; }
        if (index === 2) cell.className = 'root-cell';
        row.append(cell);
      });
      const actions = document.createElement('td');
      const edit = document.createElement('button');
      edit.className = 'row-action'; edit.textContent = 'Edit';
      edit.addEventListener('click', () => openWordDialog(entry));
      const remove = document.createElement('button');
      remove.className = 'row-action'; remove.textContent = ' ×';
      remove.addEventListener('click', async () => {
        if (await confirmAction('Remove word?', 'Remove ' + entry.word + ' from your vocabulary?')) {
          await removeVocab(entry.key);
          renderDictionary();
        }
      });
      actions.append(edit, remove);
      row.append(actions);
      $('#dictRows').append(row);
    }
  }

  async function showVocabTab(name) {
    const names = ['words', 'roots', 'verbs'];
    if (!names.includes(name)) return;
    await loadVocab();
    names.forEach(tab => {
      document.querySelectorAll('[data-vocab-tab]').forEach(button => button.classList.toggle('active', button.dataset.vocabTab === name));
      const panel = document.getElementById(`vocab${tab[0].toUpperCase() + tab.slice(1)}Panel`);
      if (panel) panel.classList.toggle('active', tab === name);
    });
    if (name === 'words') renderDictionary();
    if (name === 'roots') renderRoots($('#rootSearch').value);
    if (name === 'verbs') renderVerbRoots($('#verbSearch').value);
  }

  function groupByRoot(entries) {
    const groups = new Map();
    for (const entry of entries) {
      const key = normaliseRoot(entry.root);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, { key, root: String(entry.root).trim(), entries: [] });
      groups.get(key).entries.push(entry);
    }
    return groups;
  }

  function renderRoots(query = '') {
    const entries = state.vocabCache || [];
    const groups = [...groupByRoot(entries).values()];
    const q = normaliseRoot(query);
    const textQuery = String(query || '').trim().toLowerCase();
    const filtered = groups.filter(group => {
      if (!query) return true;
      return group.key.includes(q) || group.entries.some(entry =>
        `${entry.word} ${entry.translation} ${entry.note}`.toLowerCase().includes(textQuery));
    }).sort((a, b) => b.entries.length - a.entries.length || a.root.localeCompare(b.root, 'ar'));
    $('#rootResults').replaceChildren();
    $('#rootCount').textContent = `${groups.length} roots · ${filtered.length} shown`;
    for (const group of filtered) {
      const button = makeElement('button', 'root-result');
      button.type = 'button';
      const top = makeElement('span', 'root-result-top');
      top.append(makeElement('b', 'root-result-ar', group.root));
      top.append(makeElement('small', 'root-result-count', `${group.entries.length} forms`));
      button.append(top);
      const examples = group.entries.slice(0, 3).map(entry => entry.word).join(' · ');
      button.append(makeElement('small', 'root-result-examples', examples));
      button.addEventListener('click', () => renderRootDetail(group.key));
      $('#rootResults').append(button);
    }
    if (!filtered.length) $('#rootResults').append(makeElement('p', 'explorer-empty', 'No roots found. Import a dictionary containing root fields first.'));
  }

  function renderRootDetail(rootKey) {
    const entries = (state.vocabCache || []).filter(entry => normaliseRoot(entry.root) === rootKey);
    const root = entries[0]?.root || rootKey.split('').join(' ');
    const detail = $('#rootDetail'); detail.replaceChildren();
    detail.append(makeElement('p', 'eyebrow', 'ROOT FAMILY'));
    detail.append(makeElement('h3', 'root-detail-heading', root));
    detail.append(makeElement('p', 'small-note', `${entries.length} imported entries sharing this root. Related forms are grouped from the dictionary you imported; they are not generated guesses.`));
    const reference = makeElement('a', 'dictionary-source-link', 'Compare this root in Arabic Almanac (Hans Wehr, Lane and Hava)');
    reference.href = 'https://www.ejtaal.net/'; reference.target = '_blank'; reference.rel = 'noopener noreferrer';
    detail.append(reference);
    const sorted = [...entries].sort((a,b) => a.word.localeCompare(b.word, 'ar'));
    const list = makeElement('div', 'root-family-list');
    for (const entry of sorted) {
      const card = makeElement('article', 'root-word-card');
      card.append(makeElement('div', 'root-word-ar', entry.word));
      card.append(makeElement('div', 'root-word-meaning', entry.translation));
      if (entry.note) card.append(makeElement('div', 'root-word-note', entry.note));
      list.append(card);
    }
    detail.append(list);
  }

  function renderVerbRoots(query = '') {
    const entries = (state.vocabCache || []).filter(entry =>
      ['past','present','imperative','jussive','subjunctive'].includes(classifyMorphology(entry)) && normaliseRoot(entry.root));
    const groups = [...groupByRoot(entries).values()];
    const q = normaliseRoot(query), textQuery = String(query || '').trim().toLowerCase();
    const filtered = groups.filter(group => !query || group.key.includes(q) ||
      group.entries.some(entry => `${entry.word} ${entry.translation} ${entry.note}`.toLowerCase().includes(textQuery)))
      .sort((a,b) => b.entries.length-a.entries.length || a.root.localeCompare(b.root, 'ar'));
    $('#verbRootResults').replaceChildren();
    $('#verbRootCount').textContent = `${groups.length} verb roots · ${filtered.length} shown`;
    for (const group of filtered) {
      const button = makeElement('button', 'root-result');
      button.type = 'button';
      const top = makeElement('span', 'root-result-top');
      top.append(makeElement('b', 'root-result-ar', group.root));
      top.append(makeElement('small', 'root-result-count', `${group.entries.length} forms`));
      button.append(top);
      button.append(makeElement('small', 'root-result-examples', group.entries.slice(0, 2).map(entry => entry.word).join(' · ')));
      button.addEventListener('click', () => renderVerbRootDetail(group.key));
      $('#verbRootResults').append(button);
    }
    if (!filtered.length) $('#verbRootResults').append(makeElement('p', 'explorer-empty', 'No verb groups found. Import entries with roots and tense labels first.'));
  }

  function renderVerbRootDetail(rootKey) {
    const entries = (state.vocabCache || []).filter(entry => normaliseRoot(entry.root) === rootKey &&
      ['past','present','imperative','jussive','subjunctive','verbal noun','active participle','passive participle'].includes(classifyMorphology(entry)));
    const root = entries[0]?.root || rootKey.split('').join(' ');
    const detail = $('#verbDetail'); detail.replaceChildren();
    detail.append(makeElement('p', 'eyebrow', 'AVAILABLE VERB FORMS'));
    detail.append(makeElement('h3', 'root-detail-heading', root));
    detail.append(makeElement('p', 'small-note', 'Only forms present in your imported dictionary are shown. Missing pronoun slots are not automatically generated.'));
    const labels = [
      ['past','Past'], ['present','Present'], ['imperative','Imperative'], ['jussive','Jussive'], ['subjunctive','Subjunctive'],
      ['verbal noun','Verbal noun (maṣdar)'], ['active participle','Active participle'], ['passive participle','Passive participle']
    ];
    for (const [type, title] of labels) {
      const items = entries.filter(entry => classifyMorphology(entry) === type);
      if (!items.length) continue;
      const section = makeElement('section', 'verb-form-section');
      section.append(makeElement('h4', 'verb-form-heading', `${title} · ${items.length}`));
      const table = makeElement('div', 'verb-form-list');
      for (const entry of items) {
        const row = makeElement('div', 'verb-form-row');
        row.append(makeElement('div', 'verb-form-ar', entry.word));
        const info = makeElement('div', 'verb-form-info');
        const person = extractPronounLabel(entry.note);
        if (person) info.append(makeElement('span', 'verb-pronoun', `Pronoun: ${person}`));
        info.append(makeElement('b', '', entry.translation));
        if (entry.note) info.append(makeElement('small', 'verb-form-note', entry.note));
        row.append(info); table.append(row);
      }
      section.append(table); detail.append(section);
    }
    if (!entries.length) detail.append(makeElement('p', 'explorer-empty', 'No labelled conjugations were found for this root.'));
  }

  function openWordDialog(entry = {}) {
    $('#wordDialogTitle').textContent = entry.key ? 'Edit vocabulary' : 'Add a word';
    $('#wordArabic').value = entry.word || ''; $('#wordMeaning').value = entry.translation || '';
    $('#wordRoot').value = entry.root || ''; $('#wordType').value = entry.type || '';
    $('#wordNote').value = entry.note || ''; $('#wordForm').dataset.originalKey = entry.key || '';
    $('#wordDialog').showModal();
  }

  async function confirmAction(title, message) {
    $('#confirmTitle').textContent = title; $('#confirmMessage').textContent = message;
    const dialog = $('#confirmDialog'); dialog.showModal();
    return new Promise(resolve => {
      const finish = value => { dialog.removeEventListener('close', onClose); resolve(value); };
      const onClose = () => finish(dialog.returnValue === 'confirm');
      dialog.addEventListener('close', onClose, { once: true });
    });
  }

  function downloadJson(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = filename; link.click(); URL.revokeObjectURL(url);
  }

  async function importVocabFile(file, legacy = false) {
    if (!file) return;
    try {
      const text = await file.text();
      let entries, contextualMeanings = [];
      if (legacy) {
        const match = text.match(/(?:window\.)?DICT\s*=\s*(\{[\s\S]*?\})\s*;?\s*(?:\/\/.*)?$/);
        if (!match) throw new Error('Could not find a DICT object in this file.');
        const parsed = JSON.parse(match[1]);
        entries = (parsed.E || []).map(item => ({
          word: item.a || item.A || item.w,
          translation: item.e || item.E || item.m,
          root: item.r || '', note: item.n || '',
          type: item.t || item.type || '',
          sourceId: item.c || ''
        }));
      } else {
        const parsed = JSON.parse(text);
        entries = Array.isArray(parsed) ? parsed : parsed.entries;
        contextualMeanings = Array.isArray(parsed.contextualMeanings) ? parsed.contextualMeanings : [];
      }
      if (!Array.isArray(entries)) throw new Error('This JSON does not contain a vocabulary entries array.');
      const result = await bulkImportVocab(entries, legacy ? ('Imported from ' + file.name) : 'Imported JSON');
      const contextCount = await importContextMeanings(contextualMeanings);
      notify('Imported ' + result.added + '; updated ' + (result.replacedStarter || 0) + ' starter entries; skipped ' + result.skipped + ' duplicates or incomplete entries; added ' + contextCount + ' contextual examples.');
      await renderDictionary();
    } catch (error) { console.error(error); notify(error.message || 'Could not import this file.'); }
  }

  async function importContextMeanings(items) {
    let added = 0;
    const existing = (await dbRequest(CONTEXT_MEANINGS, 'readonly', 'getAll')) || [];
    for (const item of items || []) {
      const word = String(item.word || '').trim();
      const translation = String(item.translation || '').trim();
      const context = String(item.context || '').trim();
      const wordKey = vocabKey(word);
      if (!wordKey || !translation || !context) continue;
      const duplicate = existing.find(entry =>
        entry.wordKey === wordKey && normaliseContext(entry.context) === normaliseContext(context));
      if (duplicate) continue;
      const record = {
        id: String(item.id || ('context-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9))),
        wordKey, word, translation, context,
        line: String(item.line || ''),
        bookTitle: String(item.bookTitle || 'Imported context'),
        page: Number(item.page) || 1,
        source: String(item.source || 'Imported contextual meaning'),
        updatedAt: Number(item.updatedAt) || Date.now()
      };
      await dbRequest(CONTEXT_MEANINGS, 'readwrite', 'put', record);
      existing.push(record);
      added++;
    }
    return added;
  }

  async function exportLookupCache() {
    const cached = (await dbRequest(LOOKUP_CACHE, 'readonly', 'getAll')) || [];
    const entries = cached.filter(item => !item.notFound && item.definitions && item.definitions.length);
    downloadJson({
      schema: 'nass-offline-lookups',
      version: 1,
      note: 'Machine-extracted Wiktionary definitions; check meanings in context.',
      entries
    }, 'nass-offline-lookups.json');
    notify('Exported ' + entries.length + ' cached dictionary lookups.');
  }

  async function exportVocab() {
    const entries = await loadVocab();
    const contextualMeanings = (await dbRequest(CONTEXT_MEANINGS, 'readonly', 'getAll')) || [];
    downloadJson({
      schema: 'nass-vocab', version: 2,
      entries: entries.map(({ word, translation, root, type, note, source }) => ({ word, translation, root, type, note, source })),
      contextualMeanings: contextualMeanings.map(({ word, translation, context, line, bookTitle, page, source, updatedAt }) =>
        ({ word, translation, context, line, bookTitle, page, source, updatedAt }))
    }, 'nass-vocabulary.json');
    notify('Exported ' + entries.length + ' words and ' + contextualMeanings.length + ' contextual examples.');
  }


  async function leaveReader() {
    await saveProgress().catch(error => console.warn('Could not save reading progress:', error));
    closeReaderState();
    $('#reader').classList.add('hidden');
    $('.shell').classList.remove('hidden');
    showView('library');
    await renderLibrary();
  }

  function attachEvents() {
    ['addPdfTop', 'addPdfHero', 'addPdfEmpty'].forEach(id => $(`#${id}`).addEventListener('click', () => $('#pdfInput').click()));
    $('#pdfInput').addEventListener('change', async event => { await addPdfFiles(event.target.files); event.target.value = ''; });
    document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
    document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => showView(button.dataset.go)));
    $('#backToLibrary').addEventListener('click', leaveReader);
    $('#prevPage').addEventListener('click', () => goToPage(state.page - 1));
    $('#nextPage').addEventListener('click', () => goToPage(state.page + 1));
    $('#pageInput').addEventListener('change', event => goToPage(event.target.value));
    $('#zoomIn').addEventListener('click', () => { state.zoom = Math.min(2.5, state.zoom + .15); renderPage(); });
    $('#zoomOut').addEventListener('click', () => { state.zoom = Math.max(.55, state.zoom - .15); renderPage(); });
    $('#ocrButton').addEventListener('click', () => {
      state.ocrEnabled = !state.ocrEnabled;
      $('#ocrButton').classList.toggle('active', state.ocrEnabled);
      $('#ocrButton').textContent = state.ocrEnabled ? 'OCR enabled' : 'Recognise Arabic words';
      if (state.ocrEnabled) runOcrForCurrentPage();
      else { state.ocrRun++; $('#pageMount .ocr-layer')?.remove(); $('#readerStatus').textContent = 'Arabic recognition paused.'; }
    });
    $('#downloadPdf').addEventListener('click', async () => {
      if (!state.activeBook) return;
      const url = URL.createObjectURL(state.activeBook.blob), link = document.createElement('a');
      link.href = url; link.download = state.activeBook.name; link.click(); URL.revokeObjectURL(url);
    });
    $('#removePdf').addEventListener('click', async () => {
      if (!state.activeBook || !(await confirmAction('Remove PDF?', 'This removes the PDF from this browser only.'))) return;
      await dbRequest(BOOKS, 'readwrite', 'delete', state.activeBook.id); await leaveReader(); notify('PDF removed from this browser.');
    });
    $('#dictSearch').addEventListener('input', renderDictionary);
    $('#rootSearch').addEventListener('input', event => renderRoots(event.target.value));
    $('#verbSearch').addEventListener('input', event => renderVerbRoots(event.target.value));
    document.querySelectorAll('[data-vocab-tab]').forEach(button =>
      button.addEventListener('click', () => showVocabTab(button.dataset.vocabTab)));
    $('#addWordBtn').addEventListener('click', () => openWordDialog());
    $('#exportVocab').addEventListener('click', exportVocab);
    $('#exportLookups').addEventListener('click', exportLookupCache);
    $('#importVocab').addEventListener('change', event => { importVocabFile(event.target.files[0]); event.target.value = ''; });
    $('#importLegacy').addEventListener('change', event => { importVocabFile(event.target.files[0], true); event.target.value = ''; });
    document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => document.getElementById(button.dataset.close).close()));
    $('#wordForm').addEventListener('submit', async event => {
      event.preventDefault();
      const form = event.currentTarget, oldKey = form.dataset.originalKey;
      try {
        if (oldKey && oldKey !== vocabKey($('#wordArabic').value)) await removeVocab(oldKey);
        await saveVocab({ word: $('#wordArabic').value, translation: $('#wordMeaning').value, root: $('#wordRoot').value, type: $('#wordType').value, note: $('#wordNote').value });
        $('#wordDialog').close(); notify('Vocabulary entry saved.'); await renderDictionary();
      } catch (error) { notify(error.message); }
    });
  }

  async function init() {
    attachEvents();
    try { await openDatabase(); await seedVocab(); await loadVocab(); await renderLibrary(); }
    catch (error) { console.error(error); notify(error.message || 'Could not initialise local storage.'); }
  }
  document.addEventListener('DOMContentLoaded', init);
})();