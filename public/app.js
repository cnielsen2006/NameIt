'use strict';

(() => {
  // ---------------------------------------------------------------- config
  const MAX_EDGE = 1568;
  const JPEG_QUALITY = 0.9;
  const REQUEST_TIMEOUT_MS = 120000;
  const STORE_KEY = 'nameit.language';
  const OTHER = '__other__';

  const LANGUAGES = [
    'Spanish', 'French', 'German', 'Italian', 'Portuguese', 'Dutch', 'Swedish', 'Norwegian', 'Danish',
    'Polish', 'Russian', 'Ukrainian', 'Greek', 'Turkish', 'Arabic', 'Hebrew', 'Hindi',
    'Mandarin Chinese', 'Cantonese', 'Japanese', 'Korean', 'Vietnamese', 'Thai', 'Indonesian', 'Tagalog',
  ];

  // Language name -> BCP-47 tag for speechSynthesis. Extra entries help when the user types an "Other" language.
  const LANG_CODES = {
    'Spanish': 'es-ES', 'French': 'fr-FR', 'German': 'de-DE', 'Italian': 'it-IT', 'Portuguese': 'pt-BR',
    'Dutch': 'nl-NL', 'Swedish': 'sv-SE', 'Norwegian': 'nb-NO', 'Danish': 'da-DK', 'Polish': 'pl-PL',
    'Russian': 'ru-RU', 'Ukrainian': 'uk-UA', 'Greek': 'el-GR', 'Turkish': 'tr-TR', 'Arabic': 'ar-SA',
    'Hebrew': 'he-IL', 'Hindi': 'hi-IN', 'Mandarin Chinese': 'zh-CN', 'Cantonese': 'zh-HK',
    'Japanese': 'ja-JP', 'Korean': 'ko-KR', 'Vietnamese': 'vi-VN', 'Thai': 'th-TH', 'Indonesian': 'id-ID',
    'Tagalog': 'fil-PH',
    'Chinese': 'zh-CN', 'Mandarin': 'zh-CN', 'Czech': 'cs-CZ', 'Finnish': 'fi-FI', 'Hungarian': 'hu-HU',
    'Romanian': 'ro-RO', 'Bulgarian': 'bg-BG', 'Croatian': 'hr-HR', 'Slovak': 'sk-SK', 'Catalan': 'ca-ES',
    'Bengali': 'bn-IN', 'Tamil': 'ta-IN', 'Urdu': 'ur-PK', 'Persian': 'fa-IR', 'Malay': 'ms-MY',
    'Filipino': 'fil-PH', 'Swahili': 'sw-KE', 'Latin': 'la',
  };
  const CODE_BY_LOWER = Object.fromEntries(Object.entries(LANG_CODES).map(([k, v]) => [k.toLowerCase(), v]));

  const params = new URLSearchParams(location.search);
  const DEMO = params.has('demo') ? params.get('demo') : null; // '' for ?demo, 'error' / 'none' to force those states

  const DEMO_OBJECTS = [
    { id: 0, english: 'desk', translation: 'el escritorio', romanization: '', alternatives: [{ word: 'la mesa', romanization: '', note: 'more general' }], box: { x: 0.05, y: 0.55, w: 0.9, h: 0.4 } },
    { id: 1, english: 'coffee mug', translation: 'la taza', romanization: '', box: { x: 0.12, y: 0.4, w: 0.15, h: 0.18 },
      outline: [[0.13, 0.41], [0.24, 0.41], [0.245, 0.45], [0.27, 0.46], [0.27, 0.52], [0.245, 0.53], [0.24, 0.575], [0.13, 0.575]] },
    { id: 2, english: 'laptop', translation: 'el portátil', romanization: '', alternatives: [{ word: 'la computadora portátil', romanization: '', note: 'Latin America' }, { word: 'el ordenador portátil', romanization: '', note: 'Spain' }], box: { x: 0.35, y: 0.3, w: 0.35, h: 0.3 } },
    { id: 3, english: 'plant', translation: 'la planta', romanization: 'la plan-ta', box: { x: 0.75, y: 0.1, w: 0.18, h: 0.4 },
      outline: [[0.84, 0.1], [0.92, 0.25], [0.88, 0.33], [0.9, 0.5], [0.78, 0.5], [0.8, 0.33], [0.76, 0.25]] },
    { id: 4, english: 'lamp', translation: 'la lámpara', romanization: '', box: { x: 0.08, y: 0.08, w: 0.15, h: 0.3 } },
  ];

  // ---------------------------------------------------------------- dom
  const $ = (id) => document.getElementById(id);
  const main = $('main'), stage = $('stage'), dropzone = $('dropzone'), viewer = $('viewer');
  const imgwrap = $('imgwrap'), img = $('img'), overlay = $('overlay'), tooltip = $('tooltip'), veil = $('veil');
  const panel = $('panel'), card = $('card'), drillbar = $('drillbar'), listwrap = $('listwrap'), wordlist = $('wordlist');
  const langSel = $('lang'), langOther = $('langOther'), fileInput = $('file'), toast = $('toast');
  const modeSeg = $('modeSeg'), dirSeg = $('dirSeg');
  const progressText = $('progressText'), fill = $('fill'), bar = $('bar'), nextBtn = $('nextBtn'), resetBtn = $('resetBtn');
  const micBtn = $('micBtn'), micLabel = $('micLabel');

  // ---------------------------------------------------------------- state
  const state = {
    image: null,          // { dataUrl, base64, width, height }
    entry: null,          // saved record for this image: { id, dataUrl, thumb, results: { [language]: { objects, statuses } } }
    objects: [],          // normalised objects + DOM refs + status
    view: 'empty',        // empty | loading | error | none | results
    error: '',
    analysedLanguage: '',
    analysedResult: null, // the saved { objects, statuses } record now on screen
    mode: 'explore',      // explore | drill
    dir: 'recall',        // recall | find
    hover: null,
    pinned: null,
    current: null,        // recall: object being quizzed
    revealed: false,
    advancing: false,     // recall: answered correctly aloud, about to move on
    target: null,        // find: object whose word is shown
    feedback: null,       // { ok, text }
    reqId: 0,
    abort: null,
    elapsedTimer: null,
  };

  // ---------------------------------------------------------------- helpers
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  let toastTimer = 0;
  function notify(msg) {
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 6000);
  }

  function codeFor(language) {
    return CODE_BY_LOWER[String(language || '').trim().toLowerCase()] || '';
  }

  function applyLang(node, language) {
    const code = codeFor(language);
    if (code) node.lang = code; else node.removeAttribute('lang');
    node.dir = 'auto';
  }

  function pickRandom(list) { return list[Math.floor(Math.random() * list.length)]; }

  // ---------------------------------------------------------------- language persistence
  function buildLanguageSelect() {
    for (const name of LANGUAGES) {
      const o = el('option', '', name);
      o.value = name;
      langSel.append(o);
    }
    const other = el('option', '', 'Other…');
    other.value = OTHER;
    langSel.append(other);

    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { /* ignore */ }
    if (saved && typeof saved.value === 'string') {
      if (saved.value === OTHER || LANGUAGES.includes(saved.value)) langSel.value = saved.value;
      if (typeof saved.other === 'string') langOther.value = saved.other;
    }
    if (!langSel.value) langSel.value = LANGUAGES[0];
    syncOtherInput();
  }

  function syncOtherInput() { langOther.hidden = langSel.value !== OTHER; }

  function saveLanguage() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ value: langSel.value, other: langOther.value })); } catch (e) { /* ignore */ }
  }

  function getLanguage() {
    return langSel.value === OTHER ? langOther.value.trim() : langSel.value;
  }

  function onLanguageChanged() {
    saveLanguage();
    syncOtherInput();
    if (langSel.value === OTHER && !langOther.value.trim()) {
      langOther.focus();
      return;
    }
    if (!state.image) return;
    if (state.view === 'results' && getLanguage() === state.analysedLanguage) return;
    analyze();
  }

  // ---------------------------------------------------------------- model
  const MODEL_KEY = 'nameit.model';
  const modelSel = $('model');
  let defaultModel = '';

  function getModel() { return modelSel.value || defaultModel; }

  // Saved labels are kept per language and per model, so switching back costs nothing.
  function resultKey(language) { return language + ' · ' + getModel(); }
  function savedResult(entry, language) {
    // entries saved before the model selector existed are keyed by language alone
    return entry.results[resultKey(language)] || entry.results[language] || null;
  }

  async function loadModels() {
    let data = null;
    try {
      const res = await fetch('/api/models');
      if (res.ok) data = await res.json();
    } catch (e) { /* server unreachable: leave the list empty and let the server choose */ }
    const models = data && Array.isArray(data.models) ? data.models : [];
    defaultModel = (data && data.default) || '';
    modelSel.replaceChildren();
    for (const m of models) modelSel.append(new Option(m.label, m.id));
    let wanted = defaultModel;
    try { wanted = localStorage.getItem(MODEL_KEY) || defaultModel; } catch (e) { /* ignore */ }
    modelSel.value = models.some((m) => m.id === wanted) ? wanted : defaultModel;
    modelSel.closest('.field').hidden = models.length === 0;
    modelSel.addEventListener('change', () => {
      try { localStorage.setItem(MODEL_KEY, modelSel.value); } catch (e) { /* ignore */ }
      if (state.image) analyze();
    });
  }

  // ---------------------------------------------------------------- saved images
  // Recent images live in the browser's IndexedDB (they are too large for localStorage),
  // together with the labels already fetched for each language and the drill progress,
  // so reopening a picture needs no new request.
  const HISTORY_MAX = 12;
  const CURRENT_KEY = DEMO !== null ? 'nameit.demo.current' : 'nameit.current';
  const store = (() => {
    const DB = DEMO !== null ? 'nameit-demo' : 'nameit';
    const STORE_NAME = 'images';
    let dbp = null;
    const open = () => (dbp = dbp || new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
    const run = async (mode, fn) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const req = fn(tx.objectStore(STORE_NAME));
        tx.oncomplete = () => resolve(req && req.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    };
    // Storage can be unavailable (private windows, blocked site data): the app then just forgets.
    const safe = (p, fallback) => p.catch((e) => { console.warn('NameIt storage:', e); return fallback; });
    return {
      get: (id) => safe(run('readonly', (s) => s.get(id)), undefined),
      all: () => safe(run('readonly', (s) => s.getAll()), []),
      put: (entry) => safe(run('readwrite', (s) => s.put(entry)), undefined),
      remove: (id) => safe(run('readwrite', (s) => s.delete(id)), undefined),
    };
  })();

  async function hashOf(text) {
    try {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(buf).slice(0, 12), (b) => b.toString(16).padStart(2, '0')).join('');
    } catch (e) {
      return 'img-' + Date.now().toString(36);
    }
  }

  function makeThumb(dataUrl) {
    return new Promise((resolve) => {
      const im = new Image();
      im.onload = () => {
        const scale = Math.min(1, 240 / Math.max(im.naturalWidth, im.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(im.naturalWidth * scale));
        c.height = Math.max(1, Math.round(im.naturalHeight * scale));
        c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', 0.7));
      };
      im.onerror = () => resolve(dataUrl);
      im.src = dataUrl;
    });
  }

  function rememberCurrent(id) {
    try {
      if (id) localStorage.setItem(CURRENT_KEY, id); else localStorage.removeItem(CURRENT_KEY);
    } catch (e) { /* ignore */ }
  }

  async function renderHistory() {
    const entries = (await store.all()).sort((a, b) => b.usedAt - a.usedAt);
    // keep only the most recent few
    for (const old of entries.splice(HISTORY_MAX)) store.remove(old.id);
    const list = $('historyList');
    list.replaceChildren();
    for (const entry of entries) {
      const li = el('li');
      const b = el('button', 'thumb');
      b.type = 'button';
      const isCurrent = !!state.entry && state.entry.id === entry.id;
      b.setAttribute('aria-current', String(isCurrent));
      const langs = [...new Set(Object.entries(entry.results || {}).map(([k, r]) => r.language || k))];
      const isList = Array.isArray(entry.words);
      const done = isList ? 'Translated into ' : 'Labelled in ';
      b.title = (isList ? `Word list (${entry.words.length}): ${entry.words.slice(0, 6).join(', ')}${entry.words.length > 6 ? '…' : ''}\n` : '')
        + (langs.length ? done + langs.join(', ') : isList ? 'Not translated yet' : 'Not labelled yet');
      const im = el('img');
      im.src = entry.thumb || entry.dataUrl;
      im.alt = (isList ? 'Saved word list' : 'Saved image') + (langs.length ? ', ' + done.toLowerCase() + langs.join(', ') : '');
      b.append(im);
      b.addEventListener('click', () => { if (!isCurrent) showEntry(entry); });
      const x = el('button', 'thumb-remove', '×');
      x.type = 'button';
      x.title = 'Remove from recent';
      x.setAttribute('aria-label', `Remove this ${isList ? 'word list' : 'image'} from recent`);
      x.addEventListener('click', () => removeEntry(entry.id));
      li.append(b, x);
      list.append(li);
    }
    $('history').hidden = entries.length === 0;
  }

  async function removeEntry(id) {
    await store.remove(id);
    if (state.entry && state.entry.id === id) {
      if (state.abort) state.abort.abort();
      state.reqId++;
      state.entry = null;
      state.image = null;
      rememberCurrent(null);
      resetObjects();
      setView('empty');
    }
    renderHistory();
  }

  function showEntry(entry) {
    entry.usedAt = Date.now();
    entry.results = entry.results || {};
    store.put(entry);
    state.entry = entry;
    state.image = {
      dataUrl: entry.dataUrl,
      base64: entry.dataUrl.slice(entry.dataUrl.indexOf(',') + 1),
      width: entry.width,
      height: entry.height,
    };
    rememberCurrent(entry.id);
    const relabel = $('relabelBtn');
    relabel.textContent = Array.isArray(entry.words) ? 'Re-translate' : 'Re-label';
    relabel.title = Array.isArray(entry.words) ? 'Ask the model to translate the words again' : 'Ask the model to find and name the objects again';
    img.alt = Array.isArray(entry.words) ? 'Your word list, one tile per word' : 'Your uploaded image with highlighted objects';
    img.src = entry.dataUrl;
    miniImg.src = entry.thumb || entry.dataUrl;
    view.s = 1; view.cx = 0.5; view.cy = 0.5;
    resetObjects();
    fitImage();
    renderHistory();
    analyze();
  }

  // Save drill progress for the current image and language whenever it changes.
  function persistProgress() {
    if (!state.entry || state.view !== 'results') return;
    const saved = state.analysedResult;
    if (!saved) return;
    const statuses = state.objects.map((o) => o.status);
    if (String(saved.statuses) === String(statuses)) return;
    saved.statuses = statuses;
    store.put(state.entry);
  }

  async function restoreLast() {
    let id = null;
    try { id = localStorage.getItem(CURRENT_KEY); } catch (e) { /* ignore */ }
    const entry = id ? await store.get(id) : null;
    if (entry && !state.image) showEntry(entry); else renderHistory();
  }

  // ---------------------------------------------------------------- image input
  function processImage(source, sw, sh) {
    const scale = Math.min(1, MAX_EDGE / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // flatten transparency for JPEG
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    return { dataUrl, base64: dataUrl.slice(dataUrl.indexOf(',') + 1), width: w, height: h };
  }

  async function loadFile(file) {
    if (!file || !String(file.type).startsWith('image/')) {
      notify('That does not look like an image file.');
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const im = new Image();
      await new Promise((resolve, reject) => { im.onload = resolve; im.onerror = reject; im.src = url; });
      setImage(processImage(im, im.naturalWidth, im.naturalHeight));
    } catch (e) {
      notify('Could not read that image. Try a JPEG, PNG, WebP or GIF.');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function makeSampleImage() {
    const c = document.createElement('canvas');
    c.width = 1200; c.height = 800;
    const g = c.getContext('2d');
    const bg = g.createLinearGradient(0, 0, 0, 800);
    bg.addColorStop(0, '#dfe7f5'); bg.addColorStop(1, '#a9b8d4');
    g.fillStyle = bg; g.fillRect(0, 0, 1200, 800);
    const rect = (b, color, r) => {
      g.fillStyle = color;
      g.beginPath();
      g.roundRect(b.x * 1200, b.y * 800, b.w * 1200, b.h * 800, r);
      g.fill();
    };
    const [desk, mug, laptop, plant, lamp] = DEMO_OBJECTS.map((o) => o.box);
    rect(desk, '#8b5a2b', 12);
    rect(lamp, '#f2c14e', 40);
    rect(plant, '#2f8f4e', 60);
    rect(laptop, '#2b2f3a', 10);
    rect(mug, '#e4572e', 14);
    g.fillStyle = '#fff';
    g.font = '28px sans-serif';
    g.fillText('Sample image', 20, 780);
    return processImage(c, 1200, 800);
  }

  async function setImage(image) {
    const id = await hashOf(image.base64);
    // The same picture chosen again reuses its saved labels.
    const entry = (await store.get(id)) || {
      id,
      dataUrl: image.dataUrl,
      width: image.width,
      height: image.height,
      thumb: await makeThumb(image.dataUrl),
      addedAt: Date.now(),
      results: {},
    };
    showEntry(entry);
  }

  // ---------------------------------------------------------------- word lists
  // A word list becomes a picture: the words drawn as a grid of tiles, one tile per word, and
  // each tile is that word's box. Explore, both drill directions, zoom, history and the saved
  // labels per language then work exactly as for a photo. The translations come from
  // /api/translate instead of /api/analyze.
  const MAX_WORDS = 150;
  const MAX_WORD_LENGTH = 80;

  /** The learner's text -> { words, error }: one entry per line, cleaned and de-duplicated. */
  function parseWordList(text) {
    let lines = String(text || '').split(/\r?\n/);
    // A single line of comma- or semicolon-separated words is a list too.
    if (lines.filter((l) => l.trim()).length === 1 && /[,;]/.test(text)) lines = text.split(/[,;]/);
    const seen = new Set();
    const words = [];
    for (const line of lines) {
      const word = line
        .replace(/^\s*(?:[-*•·–]|\d+[.)])\s+/, '') // list bullets and numbering
        .replace(/\s+/g, ' ')
        .trim();
      if (!word || seen.has(word.toLowerCase())) continue;
      seen.add(word.toLowerCase());
      words.push(word);
    }
    const long = words.find((w) => w.length > MAX_WORD_LENGTH);
    let error = '';
    if (!words.length) error = 'Type at least one word.';
    else if (words.length > MAX_WORDS) error = `${words.length} words. Use at most ${MAX_WORDS} at a time.`;
    else if (long) error = `"${long.slice(0, 30)}…" is too long. Use one word or short phrase per line.`;
    return { words, error };
  }

  /** Tile grid for n words: picture size and each tile's box as fractions, by position only. */
  function wordLayout(n) {
    const cols = n <= 4 ? Math.max(1, n) : Math.min(8, Math.ceil(Math.sqrt(n * 1.6)));
    const rows = Math.ceil(n / cols);
    const scale = n <= 30 ? 2 : 1.25; // drawn larger than shown, so the text stays sharp when zoomed
    const cellW = 300 * scale, cellH = 120 * scale, gap = 18 * scale, pad = 28 * scale;
    const width = Math.round(pad * 2 + cols * cellW + (cols - 1) * gap);
    const height = Math.round(pad * 2 + rows * cellH + (rows - 1) * gap);
    const cells = [];
    for (let i = 0; i < n; i++) {
      const c = i % cols, r = Math.floor(i / cols);
      const x = pad + c * (cellW + gap), y = pad + r * (cellH + gap);
      cells.push({ px: { x, y, w: cellW, h: cellH }, box: { x: x / width, y: y / height, w: cellW / width, h: cellH / height } });
    }
    return { width, height, scale, cells };
  }

  /** The tile picture for a word list, as a PNG (text stays crisper than in a JPEG). */
  function drawWordImage(words) {
    const layout = wordLayout(words.length);
    const c = document.createElement('canvas');
    c.width = layout.width;
    c.height = layout.height;
    const g = c.getContext('2d');
    g.fillStyle = '#eef0f6';
    g.fillRect(0, 0, c.width, c.height);
    const s = layout.scale;
    words.forEach((word, i) => {
      const { x, y, w, h } = layout.cells[i].px;
      g.fillStyle = '#ffffff';
      g.strokeStyle = '#cfd4e2';
      g.lineWidth = 2 * s;
      g.beginPath();
      g.roundRect(x, y, w, h, 14 * s);
      g.fill();
      g.stroke();
      // Largest size, from 40 down to 16, at which the word fits on at most two lines.
      const maxW = w - 32 * s;
      let lines = [word], size = 16;
      for (let px = 40; px >= 16; px -= 2) {
        g.font = `600 ${px * s}px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
        const wrapped = [];
        let line = '';
        for (const part of word.split(' ')) {
          const tryLine = line ? line + ' ' + part : part;
          if (line && g.measureText(tryLine).width > maxW) { wrapped.push(line); line = part; } else line = tryLine;
        }
        wrapped.push(line);
        if (wrapped.length <= 2 && wrapped.every((l) => g.measureText(l).width <= maxW)) { lines = wrapped; size = px; break; }
        lines = wrapped.slice(0, 2);
      }
      g.font = `600 ${size * s}px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
      g.fillStyle = '#1b2030';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const lineH = size * s * 1.2;
      lines.forEach((l, k) => {
        let text = l;
        while (text.length > 1 && g.measureText(text).width > maxW) text = text.slice(0, -2) + '…';
        g.fillText(text, x + w / 2, y + h / 2 + (k - (lines.length - 1) / 2) * lineH);
      });
    });
    return { dataUrl: c.toDataURL('image/png'), width: c.width, height: c.height };
  }

  async function setWords(words) {
    // Same list (in the same order) again -> the same saved entry and its translations.
    const id = 'words-' + (await hashOf(words.join('\n')));
    let entry = await store.get(id);
    if (!entry) {
      const image = drawWordImage(words);
      entry = {
        id,
        words,
        dataUrl: image.dataUrl,
        width: image.width,
        height: image.height,
        thumb: await makeThumb(image.dataUrl),
        addedAt: Date.now(),
        results: {},
      };
    }
    showEntry(entry);
  }

  const isWordList = () => !!(state.entry && Array.isArray(state.entry.words));

  function openWordsDialog(prefill) {
    const dlg = $('wordsDialog');
    const text = $('wordsText');
    text.value = prefill != null ? prefill : (isWordList() ? state.entry.words.join('\n') : '');
    updateWordsCount();
    if (!dlg.open) dlg.showModal();
    text.focus();
    text.setSelectionRange(text.value.length, text.value.length);
  }

  function updateWordsCount() {
    const { words, error } = parseWordList($('wordsText').value);
    const count = $('wordsCount');
    const empty = !$('wordsText').value.trim();
    count.textContent = empty ? '' : error || `${words.length} word${words.length === 1 ? '' : 's'}`;
    count.classList.toggle('bad', !empty && !!error);
    $('wordsGo').disabled = !!error;
  }

  function fitImage() {
    if (!state.image) return;
    const availW = stage.clientWidth || 600;
    const maxH = Math.max(260, window.innerHeight * 0.72);
    const scale = Math.min(1, availW / state.image.width, maxH / state.image.height);
    imgwrap.style.width = Math.max(1, Math.floor(state.image.width * scale)) + 'px';
    imgwrap.style.aspectRatio = state.image.width + ' / ' + state.image.height;
    applyZoom();
  }

  // ---------------------------------------------------------------- zoom and pan
  // The view is a scale (1 = the whole picture) and the picture point shown at the centre of
  // the frame, both as fractions, so it survives the frame being resized.
  const ZOOM_MAX = 6;
  const zoomlayer = $('zoomlayer'), minimap = $('minimap'), miniImg = $('miniImg'), miniView = $('miniView');
  const view = { s: 1, cx: 0.5, cy: 0.5 };
  let animTimer = 0;

  function geom() {
    const W = imgwrap.clientWidth || 1, H = imgwrap.clientHeight || 1;
    return { W, H, s: view.s, tx: W / 2 - view.cx * W * view.s, ty: H / 2 - view.cy * H * view.s };
  }

  function clampView() {
    view.s = Math.min(ZOOM_MAX, Math.max(1, view.s));
    const half = 0.5 / view.s;
    view.cx = Math.min(1 - half, Math.max(half, view.cx));
    view.cy = Math.min(1 - half, Math.max(half, view.cy));
  }

  function animateNext() {
    zoomlayer.classList.add('animate');
    clearTimeout(animTimer);
    animTimer = setTimeout(() => { zoomlayer.classList.remove('animate'); updateTooltip(); }, 260);
  }

  function applyZoom() {
    clampView();
    const g = geom();
    zoomlayer.style.left = g.tx + 'px';
    zoomlayer.style.top = g.ty + 'px';
    zoomlayer.style.width = g.W * g.s + 'px';
    zoomlayer.style.height = g.H * g.s + 'px';
    const zoomed = view.s > 1.001;
    imgwrap.classList.toggle('zoomed', zoomed);
    $('zoomLevel').textContent = Math.round(view.s * 100) + '%';
    $('zoomOut').disabled = !zoomed;
    $('zoomFit').disabled = !zoomed;
    $('zoomIn').disabled = view.s >= ZOOM_MAX - 0.001;
    minimap.hidden = !zoomed;
    if (zoomed) {
      const half = 0.5 / view.s;
      miniView.style.left = (view.cx - half) * 100 + '%';
      miniView.style.top = (view.cy - half) * 100 + '%';
      miniView.style.width = miniView.style.height = 100 / view.s + '%';
    }
    updateTooltip();
  }

  // Zoom to scale s, keeping the picture point under (px, py) in the frame where it is.
  function zoomTo(s, px, py) {
    const g = geom();
    if (px === undefined) { px = g.W / 2; py = g.H / 2; }
    const u = (px - g.tx) / (g.W * g.s), v = (py - g.ty) / (g.H * g.s);
    const ns = Math.min(ZOOM_MAX, Math.max(1, s));
    view.cx = u + (g.W / 2 - px) / (g.W * ns);
    view.cy = v + (g.H / 2 - py) / (g.H * ns);
    view.s = ns;
    applyZoom();
  }

  function zoomStep(factor) { animateNext(); zoomTo(view.s * factor); }

  function resetZoom(animate) {
    if (animate) animateNext();
    view.s = 1; view.cx = 0.5; view.cy = 0.5;
    applyZoom();
  }

  // While zoomed in, bring an object into view (used when drilling and when picking from the list).
  function ensureVisible(o) {
    if (!o || view.s <= 1.001) return;
    const half = 0.5 / view.s, { x, y, w, h } = o.box;
    const inside = x >= view.cx - half && x + w <= view.cx + half && y >= view.cy - half && y + h <= view.cy + half;
    if (inside) return;
    if (w > 1.8 * half || h > 1.8 * half) view.s = Math.max(1, 0.9 / Math.max(w, h));
    view.cx = x + w / 2;
    view.cy = y + h / 2;
    animateNext();
    applyZoom();
  }

  function initZoom() {
    $('zoomIn').addEventListener('click', () => zoomStep(1.5));
    $('zoomOut').addEventListener('click', () => zoomStep(1 / 1.5));
    $('zoomFit').addEventListener('click', () => resetZoom(true));

    // Wheel or trackpad: zoom around the pointer. Zooming out at full view lets the page scroll.
    imgwrap.addEventListener('wheel', (e) => {
      if (!state.image || e.target.closest('.zoombar')) return;
      if (e.deltaY > 0 && view.s <= 1.001) return;
      e.preventDefault();
      const r = imgwrap.getBoundingClientRect();
      const step = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      zoomTo(view.s * Math.exp(-step * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });

    // Drag to pan, two fingers to pinch. A drag must not also count as a click on a box.
    const pointers = new Map();
    let gesture = null;
    let swallowClick = false;
    const rel = (p) => { const r = imgwrap.getBoundingClientRect(); return { x: p.x - r.left, y: p.y - r.top }; };

    const begin = () => {
      const pts = [...pointers.values()];
      const g = geom();
      if (pts.length === 1) {
        gesture = { kind: 'pan', x: pts[0].x, y: pts[0].y, cx: view.cx, cy: view.cy, moved: false };
      } else if (pts.length === 2) {
        const m = rel({ x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 });
        gesture = {
          kind: 'pinch', moved: true, s: view.s,
          d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
          u: (m.x - g.tx) / (g.W * g.s), v: (m.y - g.ty) / (g.H * g.s),
        };
      } else {
        gesture = null;
      }
    };

    imgwrap.addEventListener('pointerdown', (e) => {
      if (!state.image || (e.pointerType === 'mouse' && e.button !== 0)) return;
      if (e.target.closest('.zoombar, .minimap, .veil')) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      begin();
    });

    imgwrap.addEventListener('pointermove', (e) => {
      if (!gesture || !pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const g = geom();
      if (gesture.kind === 'pan') {
        const dx = e.clientX - gesture.x, dy = e.clientY - gesture.y;
        if (view.s <= 1.001) return; // nothing to pan
        if (!gesture.moved && Math.abs(dx) + Math.abs(dy) < 5) return;
        if (!gesture.moved) {
          gesture.moved = true;
          imgwrap.classList.add('panning');
          try { imgwrap.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
          setHover(null);
        }
        view.cx = gesture.cx - dx / (g.W * view.s);
        view.cy = gesture.cy - dy / (g.H * view.s);
        applyZoom();
      } else {
        const pts = [...pointers.values()];
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        const m = rel({ x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 });
        const ns = Math.min(ZOOM_MAX, Math.max(1, gesture.s * d / gesture.d));
        view.s = ns;
        view.cx = gesture.u + (g.W / 2 - m.x) / (g.W * ns);
        view.cy = gesture.v + (g.H / 2 - m.y) / (g.H * ns);
        applyZoom();
      }
    });

    const end = (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      if (gesture && gesture.moved) {
        swallowClick = true;
        setTimeout(() => { swallowClick = false; }, 0);
      }
      imgwrap.classList.remove('panning');
      begin(); // one finger left after a pinch carries on panning from where it is
    };
    imgwrap.addEventListener('pointerup', end);
    imgwrap.addEventListener('pointercancel', end);
    imgwrap.addEventListener('click', (e) => {
      if (swallowClick) { e.stopPropagation(); e.preventDefault(); swallowClick = false; }
    }, true);

    // Mini-map: click or drag to move the view.
    const moveTo = (e) => {
      const r = minimap.getBoundingClientRect();
      view.cx = (e.clientX - r.left) / r.width;
      view.cy = (e.clientY - r.top) / r.height;
      applyZoom();
    };
    minimap.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      minimap.setPointerCapture(e.pointerId);
      animateNext();
      moveTo(e);
      const move = (ev) => moveTo(ev);
      const up = () => { minimap.removeEventListener('pointermove', move); minimap.removeEventListener('pointerup', up); };
      minimap.addEventListener('pointermove', move);
      minimap.addEventListener('pointerup', up);
    });

    applyZoom();
  }

  // ---------------------------------------------------------------- analysis
  function resetObjects() {
    state.objects = [];
    state.analysedResult = null;
    state.hover = state.pinned = state.current = state.target = null;
    state.revealed = false; state.advancing = false;
    state.feedback = null;
    overlay.replaceChildren();
    wordlist.replaceChildren();
  }

  function setView(view, error) {
    state.view = view;
    state.error = error || '';
    renderVeil();
    updateAll();
  }

  function stopElapsed() {
    clearInterval(state.elapsedTimer);
    state.elapsedTimer = null;
  }

  function renderVeil() {
    stopElapsed();
    veil.replaceChildren();
    veil.hidden = state.view === 'results' || state.view === 'empty';
    if (veil.hidden) return;
    const box = el('div', 'veil-card');
    box.setAttribute('role', state.view === 'error' ? 'alert' : 'status');
    const words = isWordList();
    if (state.view === 'loading') {
      box.append(el('div', 'spinner'));
      box.append(el('h2', '', words ? 'Translating your words…' : 'Finding objects…'));
      const sub = el('p', '', words ? 'This usually takes 5 to 30 seconds.' : 'This usually takes 10 to 40 seconds.');
      box.append(sub);
      const t = el('p', '', '0s');
      box.append(t);
      const started = Date.now();
      state.elapsedTimer = setInterval(() => { t.textContent = Math.round((Date.now() - started) / 1000) + 's'; }, 1000);
    } else {
      const isErr = state.view === 'error';
      box.append(el('h2', '', isErr ? 'Something went wrong' : words ? 'No words could be translated' : 'No objects found'));
      box.append(el('p', '', isErr ? state.error : words
        ? 'Check the spelling, or try other words.'
        : 'Try a different picture, or one with clearer, larger objects.'));
      const row = el('div', 'btn-row');
      const retry = el('button', 'btn primary', 'Try again');
      retry.type = 'button';
      retry.addEventListener('click', () => analyze(true));
      const other = el('button', 'btn', words ? 'Edit the list' : 'Choose another image');
      other.type = 'button';
      other.addEventListener('click', () => (words ? openWordsDialog() : fileInput.click()));
      row.append(retry, other);
      box.append(row);
      requestAnimationFrame(() => retry.focus({ preventScroll: true }));
    }
    veil.append(box);
  }

  function normaliseAlternatives(list, main) {
    const seen = new Set([String(main).toLowerCase()]);
    const out = [];
    for (const a of Array.isArray(list) ? list : []) {
      const word = String((a && a.word) || '').trim();
      if (!word || seen.has(word.toLowerCase())) continue;
      seen.add(word.toLowerCase());
      out.push({ word, romanization: String(a.romanization || '').trim(), note: String(a.note || '').trim() });
    }
    return out.slice(0, 4);
  }

  // The traced outline: at least three [x, y] points as fractions of the image, or null.
  function normaliseOutline(pts) {
    if (!Array.isArray(pts)) return null;
    const out = pts
      .filter((p) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
      .map((p) => [Math.min(Math.max(Number(p[0]), 0), 1), Math.min(Math.max(Number(p[1]), 0), 1)]);
    return out.length >= 3 ? out : null;
  }

  function normalise(list) {
    const out = [];
    for (const raw of list) {
      if (!raw || !raw.box) continue;
      let { x, y, w, h } = raw.box;
      x = Number(x); y = Number(y); w = Number(w); h = Number(h);
      if (![x, y, w, h].every(Number.isFinite)) continue;
      x = Math.min(Math.max(x, 0), 1);
      y = Math.min(Math.max(y, 0), 1);
      w = Math.min(w, 1 - x);
      h = Math.min(h, 1 - y);
      if (w <= 0.002 || h <= 0.002) continue;
      out.push({
        id: out.length,
        english: String(raw.english == null ? '' : raw.english),
        translation: String(raw.translation == null ? '' : raw.translation),
        romanization: String(raw.romanization == null ? '' : raw.romanization),
        alternatives: normaliseAlternatives(raw.alternatives, raw.translation),
        box: { x, y, w, h },
        outline: normaliseOutline(raw.outline),
        area: w * h,
        status: 'unseen',
      });
    }
    return out;
  }

  /** POST JSON to the server; the parsed reply, or an Error with the server's own message. */
  async function postJson(url, body, signal) {
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      throw new Error('Could not reach the server. Check your connection and try again.');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* non-JSON body */ }
    if (!res.ok) {
      throw new Error((data && typeof data.error === 'string' && data.error) || `The server returned an error (${res.status}).`);
    }
    return data;
  }

  /** A word list's translations, each placed on its word's tile. */
  async function requestWords(language, signal) {
    const words = state.entry.words;
    const cells = wordLayout(words.length).cells;
    let data;
    if (DEMO !== null) {
      await sleep(800);
      if (DEMO === 'error') throw new Error('Demo error: the translation service is unavailable.');
      data = { objects: words.map((w) => ({ input: w, english: w, translation: `(${w})`, romanization: '', alternatives: [] })), unknown: [] };
    } else {
      data = await postJson('/api/translate', { words, language, model: getModel() || undefined }, signal);
    }
    if (!data || !Array.isArray(data.objects)) throw new Error('The server sent an unexpected response.');
    const index = new Map(words.map((w, i) => [w.toLowerCase(), i]));
    const unknown = Array.isArray(data.unknown) ? data.unknown : [];
    if (unknown.length) {
      const shown = unknown.slice(0, 5).map((w) => `"${w}"`).join(', ') + (unknown.length > 5 ? ` and ${unknown.length - 5} more` : '');
      notify(`Couldn't translate ${shown}.`);
    }
    return data.objects
      .map((o) => {
        const i = index.get(String(o.input || '').toLowerCase());
        return i === undefined ? null : { ...o, box: cells[i].box };
      })
      .filter(Boolean);
  }

  async function requestObjects(language, signal) {
    if (isWordList()) return requestWords(language, signal);
    if (DEMO !== null) {
      await sleep(1200);
      if (DEMO === 'error') throw new Error('Demo error: the vision service is unavailable.');
      return DEMO === 'none' ? [] : DEMO_OBJECTS;
    }
    let res;
    try {
      res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: state.image.base64, mediaType: 'image/jpeg', language, model: getModel() || undefined }),
        signal,
      });
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      throw new Error('Could not reach the server. Check your connection and try again.');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* non-JSON body */ }
    if (!res.ok) {
      throw new Error((data && typeof data.error === 'string' && data.error) || `The server returned an error (${res.status}).`);
    }
    if (!data || !Array.isArray(data.objects)) throw new Error('The server sent an unexpected response.');
    return data.objects;
  }

  // force = true asks Claude again even when labels for this image and language are saved.
  async function analyze(force) {
    if (!state.image) return;
    const language = getLanguage();
    if (state.abort) state.abort.abort();
    const myReq = ++state.reqId;
    resetObjects();
    if (!language) {
      setView('error', 'Type the name of the language you want to learn, then try again.');
      langOther.focus();
      return;
    }
    const key = resultKey(language);
    const saved = force === true || !state.entry ? null : savedResult(state.entry, language);
    if (saved) {
      const list = normalise(saved.objects);
      list.forEach((o, i) => { o.status = (saved.statuses && saved.statuses[i]) || 'unseen'; });
      state.analysedLanguage = language;
      state.analysedResult = saved;
      state.objects = list;
      buildResults();
      if (state.mode === 'drill' && state.dir === 'find') state.target = chooseNext(null);
      setView(list.length ? 'results' : 'none');
      return;
    }
    const entry = state.entry;
    const ctrl = new AbortController();
    state.abort = ctrl;
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, REQUEST_TIMEOUT_MS);
    setView('loading');
    try {
      const list = normalise(await requestObjects(language, ctrl.signal));
      if (myReq !== state.reqId) return;
      state.analysedLanguage = language;
      state.objects = list;
      if (entry) {
        delete entry.results[language]; // superseded pre-selector entry, if any
        entry.results[key] = state.analysedResult = {
          language,
          objects: list.map(({ english, translation, romanization, alternatives, box, outline }) =>
            ({ english, translation, romanization, alternatives, box, ...(outline ? { outline } : {}) })),
          statuses: [],
        };
        store.put(entry);
        renderHistory();
      }
      buildResults();
      if (state.mode === 'drill' && state.dir === 'find') state.target = chooseNext(null);
      setView(list.length ? 'results' : 'none');
    } catch (e) {
      if (myReq !== state.reqId) return;
      const msg = timedOut ? 'The request took too long. Please try again.' : (e && e.message) || 'Something went wrong.';
      setView('error', msg);
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------------------------------------------------------------- results DOM
  function buildResults() {
    overlay.replaceChildren();
    wordlist.replaceChildren();

    // smaller boxes get a higher z-index so nested objects stay reachable
    const bySize = state.objects.slice().sort((a, b) => b.area - a.area);
    bySize.forEach((o, rank) => { o.z = rank + 1; });

    for (const o of state.objects) {
      const b = el('div', 'box');
      b.setAttribute('role', 'button');
      b.tabIndex = 0;
      b.style.left = (o.box.x * 100) + '%';
      b.style.top = (o.box.y * 100) + '%';
      b.style.width = (o.box.w * 100) + '%';
      b.style.height = (o.box.h * 100) + '%';
      b.style.zIndex = String(o.z);
      if (o.outline) {
        // Drawn in the box's own 0-1 space and stretched with it, so it follows zoom and resize.
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('class', 'shape');
        svg.setAttribute('viewBox', '0 0 1 1');
        svg.setAttribute('preserveAspectRatio', 'none');
        svg.setAttribute('aria-hidden', 'true');
        const poly = document.createElementNS(ns, 'polygon');
        poly.setAttribute('points', o.outline.map(([px, py]) =>
          `${((px - o.box.x) / o.box.w).toFixed(4)},${((py - o.box.y) / o.box.h).toFixed(4)}`).join(' '));
        svg.append(poly);
        b.append(svg);
        b.classList.add('has-shape');
      }
      b.addEventListener('mouseenter', () => setHover(o.id));
      b.addEventListener('mouseleave', () => setHover(null));
      b.addEventListener('focus', () => { setHover(o.id); if (b.matches(':focus-visible')) ensureVisible(o); });
      b.addEventListener('blur', () => setHover(null));
      b.addEventListener('click', (e) => { e.stopPropagation(); activate(o.id, 'box'); });
      b.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === ' ' && state.mode === 'drill' && doReveal()) return;
        activate(o.id, 'box');
      });
      overlay.append(b);
      o.boxEl = b;

      const li = el('li');
      const row = el('button', 'row');
      row.type = 'button';
      const dot = el('span', 'dot');
      const tr = el('span', 'r-tr');
      const sep = el('span', 'r-sep', '—');
      const en = el('span', 'r-en');
      row.append(dot, tr, sep, en);
      row.addEventListener('mouseenter', () => setHover(o.id));
      row.addEventListener('mouseleave', () => setHover(null));
      row.addEventListener('focus', () => setHover(o.id));
      row.addEventListener('blur', () => setHover(null));
      row.addEventListener('click', () => activate(o.id, 'list'));
      li.append(row);
      wordlist.append(li);
      o.rowEl = row; o.rowTr = tr; o.rowEn = en;
    }
  }

  // ---------------------------------------------------------------- rendering
  function drilling() { return state.mode === 'drill'; }
  function linkAllowed(o) { return !(drilling() && state.dir === 'find' && o.status !== 'known'); }
  function knownCount() { return state.objects.filter((o) => o.status === 'known').length; }
  function allKnown() { return state.objects.length > 0 && knownCount() === state.objects.length; }

  function updateBoxes() {
    state.objects.forEach((o, i) => {
      const c = o.boxEl.classList;
      for (const s of ['unseen', 'again', 'known']) c.toggle('s-' + s, drilling() && o.status === s);
      c.toggle('hl', state.hover === o.id && linkAllowed(o));
      c.toggle('active', drilling() && state.dir === 'recall' && state.current === o.id);
      c.toggle('pinned', !drilling() && state.pinned === o.id);
      let label;
      if (!drilling()) label = `${o.translation}, ${o.english}`;
      else label = `Object ${i + 1} of ${state.objects.length}` + (o.status === 'known' ? `, known: ${o.translation}` : `, ${o.status}`);
      o.boxEl.setAttribute('aria-label', label);
    });
  }

  function updateRows() {
    for (const o of state.objects) {
      const hideTr = drilling() && state.dir === 'recall' && o.status !== 'known';
      const hideEn = drilling() && state.dir === 'find' && o.status !== 'known';
      o.rowEl.classList.toggle('hl', state.hover === o.id && linkAllowed(o));
      o.rowEl.classList.toggle('s-known', drilling() && o.status === 'known');
      o.rowEl.classList.toggle('s-again', drilling() && o.status === 'again');

      o.rowTr.replaceChildren();
      if (hideTr) {
        const m = el('span', 'masked', '••••');
        m.setAttribute('role', 'img');
        m.setAttribute('aria-label', 'hidden');
        o.rowTr.append(m);
      } else {
        const t = el('span', '', o.translation);
        applyLang(t, state.analysedLanguage);
        o.rowTr.append(t);
        if (o.romanization) o.rowTr.append(el('span', 'r-rom', o.romanization));
        if (o.alternatives.length) {
          const alt = el('span', 'r-alt', 'or ' + o.alternatives.slice(0, 2).map((a) => a.word).join(', ') +
            (o.alternatives.length > 2 ? '…' : ''));
          applyLang(alt, state.analysedLanguage);
          o.rowTr.append(alt);
        }
      }

      o.rowEn.replaceChildren();
      if (hideEn) {
        const m = el('span', 'masked', '••••');
        m.setAttribute('role', 'img');
        m.setAttribute('aria-label', 'hidden');
        o.rowEn.append(m);
      } else {
        o.rowEn.textContent = o.english;
      }
    }
  }

  function speakerButton(o) {
    const b = el('button', 'speak');
    b.type = 'button';
    b.setAttribute('aria-label', 'Pronounce');
    b.title = 'Pronounce';
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
    b.addEventListener('click', () => speak(sayingsOf(o)));
    if (o.alternatives.length) {
      b.title = `Pronounce all ${o.alternatives.length + 1} words`;
      b.setAttribute('aria-label', b.title);
    }
    return b;
  }

  function wordBlock(o, withEnglish) {
    const wrap = el('div', 'word');
    const main = el('div', 'word-main');
    const tr = el('div', 'w-tr', o.translation);
    applyLang(tr, state.analysedLanguage);
    tr.dataset.say = o.id + ':0';
    main.append(tr, speakerButton(o));
    wrap.append(main);
    if (o.romanization) wrap.append(el('div', 'w-rom', o.romanization));
    if (withEnglish) wrap.append(el('div', 'w-en', o.english));
    if (o.alternatives.length) {
      const alts = el('div', 'w-alts');
      alts.append(el('div', 'w-alts-label', 'Also accepted'));
      for (const a of o.alternatives) {
        const chip = el('button', 'alt');
        chip.type = 'button';
        chip.title = 'Pronounce ' + a.word;
        const w = el('span', 'alt-word', a.word);
        applyLang(w, state.analysedLanguage);
        chip.append(w);
        if (a.romanization) chip.append(el('span', 'alt-rom', a.romanization));
        if (a.note) chip.append(el('span', 'alt-note', a.note));
        chip.dataset.say = o.id + ':' + (o.alternatives.indexOf(a) + 1);
        chip.addEventListener('click', () => speak([{ text: a.word, tag: chip.dataset.say }]));
        alts.append(chip);
      }
      wrap.append(alts);
    }
    return wrap;
  }

  function primaryButton(label, cls, handler, primary) {
    const b = el('button', 'btn ' + cls, label);
    b.type = 'button';
    if (primary) b.dataset.primary = '1';
    b.addEventListener('click', handler);
    return b;
  }

  function renderCard() {
    const hadFocus = drilling() && card.contains(document.activeElement);
    card.replaceChildren();
    card.className = 'card';

    if (state.view !== 'results') {
      const msg = state.view === 'loading' ? 'Working out what is in your picture…'
        : state.view === 'none' ? 'No objects to show.'
        : state.view === 'error' ? 'Analysis did not finish.' : '';
      card.append(el('p', 'muted', msg));
      return;
    }

    if (!drilling()) {
      const id = state.pinned !== null ? state.pinned : state.hover;
      if (id === null) {
        card.append(el('p', 'muted', 'Hover over or focus a box to see its word. Click to pin it and hear it.'));
      } else {
        card.append(wordBlock(state.objects[id], true));
      }
      return;
    }

    if (allKnown()) {
      card.classList.add('complete');
      card.append(el('h3', '', 'All done!'));
      card.append(el('p', 'muted', `You know all ${state.objects.length} words.`));
      card.append(primaryButton('Practise again', 'block primary', resetDrill, true));
    } else if (state.dir === 'recall') {
      if (state.current === null) {
        card.append(el('p', 'muted', 'Click an object in the image, or press Next for a random one.'));
      } else if (!state.revealed) {
        card.append(el('div', 'prompt', `What is this called in ${state.analysedLanguage}?`));
        if (listen.on) card.append(el('div', 'listen-line'));
        card.append(primaryButton('Reveal (Space)', 'primary block', doReveal, true));
      } else {
        card.append(wordBlock(state.objects[state.current], true));
        if (!state.advancing) {
          const g = el('div', 'grade');
          g.append(primaryButton('Again (1)', 'again', () => grade('again'), false));
          g.append(primaryButton('Got it (2)', 'good', () => grade('known'), true));
          card.append(g);
        }
      }
    } else if (state.target !== null) {
      card.append(el('div', 'prompt', 'Click the object that matches:'));
      card.append(wordBlock(state.objects[state.target], false));
    }

    if (state.feedback) {
      const f = el('div', 'feedback ' + (state.feedback.ok ? 'ok' : 'bad'), state.feedback.text);
      card.append(f);
    }

    updateListenLine();

    if (hadFocus) {
      const target = card.querySelector('[data-primary]') || nextBtn;
      target.focus({ preventScroll: true });
    }
  }

  function renderDrillbar() {
    const show = state.view === 'results' && drilling();
    drillbar.hidden = !show;
    if (!show) return;
    const total = state.objects.length, known = knownCount();
    progressText.textContent = `${known} / ${total} known`;
    fill.style.width = (total ? (known / total) * 100 : 0) + '%';
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', String(total));
    bar.setAttribute('aria-valuenow', String(known));
    nextBtn.disabled = allKnown();
    renderMic();
  }

  function updateTooltip() {
    const id = state.hover !== null ? state.hover : state.pinned;
    if (state.view !== 'results' || drilling() || id === null || !state.objects[id]) {
      tooltip.hidden = true;
      return;
    }
    const o = state.objects[id];
    tooltip.replaceChildren();
    const tr = el('div', 'tt-tr', o.translation);
    applyLang(tr, state.analysedLanguage);
    tooltip.append(tr);
    if (o.romanization) tooltip.append(el('div', 'tt-rom', o.romanization));
    if (o.alternatives.length) {
      const alt = el('div', 'tt-alt', 'or ' + o.alternatives.map((a) => a.word).join(', '));
      applyLang(alt, state.analysedLanguage);
      tooltip.append(alt);
    }
    tooltip.append(el('div', 'tt-en', o.english));
    tooltip.hidden = false;

    const z = geom();
    const W = z.W, H = z.H;
    const tw = tooltip.offsetWidth, th = tooltip.offsetHeight;
    // the box as shown, clipped to the visible frame
    let bx = z.tx + o.box.x * W * z.s, by = z.ty + o.box.y * H * z.s;
    let bw = o.box.w * W * z.s, bh = o.box.h * H * z.s;
    const x2 = Math.min(W, bx + bw), y2 = Math.min(H, by + bh);
    bx = Math.max(0, bx); by = Math.max(0, by); bw = Math.max(0, x2 - bx); bh = Math.max(0, y2 - by);
    let left = bx + bw / 2 - tw / 2;
    left = Math.max(4, Math.min(left, W - tw - 4));
    let top = by - th - 8;
    if (top < 0) {
      top = by + bh + 8;
      if (top + th > H) top = by + 8; // box fills the image: put the label inside it
    }
    tooltip.style.left = left + 'px';
    tooltip.style.top = top + 'px';
  }

  function updateAll() {
    const hasImage = !!state.image;
    main.classList.toggle('has-image', hasImage);
    main.classList.toggle('drill', drilling());
    dropzone.hidden = hasImage;
    viewer.hidden = !hasImage;
    panel.hidden = !hasImage;
    listwrap.hidden = state.view !== 'results';
    dirSeg.hidden = !drilling();
    for (const b of modeSeg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode));
    for (const b of dirSeg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.dir === state.dir));
    updateBoxes();
    updateRows();
    renderCard();
    renderDrillbar();
    updateTooltip();
    persistProgress();
    syncListening();
  }

  // ---------------------------------------------------------------- interaction
  function setHover(id) {
    if (state.hover === id) return;
    state.hover = id;
    updateBoxes();
    updateRows();
    if (!drilling()) {
      if (state.pinned === null) renderCard();
      updateTooltip();
    }
  }

  function flash(o, cls) {
    const b = o.boxEl;
    b.classList.remove(cls);
    void b.offsetWidth;
    b.classList.add(cls);
    setTimeout(() => b.classList.remove(cls), 600);
  }

  function activate(id, source) {
    const o = state.objects[id];
    if (!o) return;
    if (source === 'list' && !(drilling() && state.dir === 'find')) ensureVisible(o);
    if (!drilling()) {
      state.pinned = id;
      speak(sayingsOf(o));
      updateAll();
      return;
    }
    if (allKnown()) return;
    if (state.dir === 'recall') {
      state.current = id;
      state.revealed = false; state.advancing = false;
      state.feedback = null;
      updateAll();
    } else {
      if (source === 'list' || state.target === null) return;
      guess(o);
    }
  }

  function chooseNext(exclude) {
    const rem = state.objects.filter((o) => o.status !== 'known');
    if (!rem.length) return null;
    const pool = rem.length > 1 ? rem.filter((o) => o.id !== exclude) : rem;
    return pickRandom(pool).id;
  }

  function guess(clicked) {
    const t = state.objects[state.target];
    if (clicked.id === t.id) {
      t.status = 'known';
      flash(clicked, 'right');
      state.feedback = { ok: true, text: `Correct: ${t.translation} = ${t.english}` };
      state.target = chooseNext(t.id);
    } else {
      flash(clicked, 'wrong');
      state.feedback = { ok: false, text: 'Not that one. Try again.' };
    }
    updateAll();
  }

  function doReveal() {
    if (!drilling() || state.dir !== 'recall' || state.current === null || state.revealed) return false;
    state.revealed = true;
    updateAll();
    return true;
  }

  function grade(status) {
    if (!drilling() || state.dir !== 'recall' || state.current === null || !state.revealed || state.advancing) return;
    const o = state.objects[state.current];
    o.status = status;
    state.current = null;
    state.revealed = false; state.advancing = false;
    state.feedback = status === 'known'
      ? { ok: true, text: `Got it: ${o.translation}` }
      : { ok: false, text: 'Marked for another try. Pick an object or press Next.' };
    updateAll();
  }

  function next() {
    if (!drilling() || state.view !== 'results') return;
    state.feedback = null;
    clearTimeout(listen.timer);
    listen.timer = 0;
    if (state.dir === 'recall') {
      state.current = chooseNext(state.current);
      state.revealed = false; state.advancing = false;
      if (state.current !== null) ensureVisible(state.objects[state.current]);
    } else {
      state.target = chooseNext(state.target);
    }
    updateAll();
  }

  function resetDrill() {
    for (const o of state.objects) o.status = 'unseen';
    state.current = null;
    state.revealed = false; state.advancing = false;
    state.feedback = null;
    state.target = state.dir === 'find' ? chooseNext(null) : null;
    updateAll();
  }

  function setMode(mode) {
    if (state.mode === mode) return;
    state.mode = mode;
    state.pinned = null;
    state.current = null;
    state.revealed = false; state.advancing = false;
    state.feedback = null;
    state.target = mode === 'drill' && state.dir === 'find' ? chooseNext(null) : null;
    updateAll();
  }

  function setDir(dir) {
    if (state.dir === dir) return;
    state.dir = dir;
    state.current = null;
    state.revealed = false; state.advancing = false;
    state.feedback = null;
    state.target = dir === 'find' ? chooseNext(null) : null;
    updateAll();
  }

  // ---------------------------------------------------------------- speech
  const canSpeak = 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';
  if (!canSpeak) document.documentElement.classList.add('no-speech');

  // The browser only pronounces a language properly with a voice trained for it.
  // Left to itself it reads foreign words with the default (English) voice, so we
  // always pick a matching voice explicitly, and stay silent when there is none.
  const LANG_ALIASES = { nb: ['nb', 'no', 'nn'], fil: ['fil', 'tl'], he: ['he', 'iw'], id: ['id', 'in'] };
  let voices = [];

  function loadVoices() {
    if (!canSpeak) return;
    voices = window.speechSynthesis.getVoices() || [];
    refreshVoiceUi();
  }

  function voicesFor(code) {
    if (!code) return [];
    const [primary, region] = code.toLowerCase().split('-');
    const primaries = LANG_ALIASES[primary] || [primary];
    const scored = [];
    for (const v of voices) {
      const [vp, vr] = String(v.lang || '').toLowerCase().replace('_', '-').split('-');
      let score;
      if (primary === 'zh') {
        // Mandarin and Cantonese share "zh": never substitute one for the other.
        const cantonese = region === 'hk';
        const voiceCantonese = vp === 'yue' || (vp === 'zh' && vr === 'hk');
        if (vp !== 'zh' && vp !== 'yue') continue;
        if (cantonese !== voiceCantonese) continue;
        score = vr === region ? 20 : 10;
      } else {
        if (!primaries.includes(vp)) continue;
        score = vr === region ? 20 : 10;
      }
      // Neural voices sound far better than the old built-in ones.
      if (/natural|neural/i.test(v.name)) score += 8;
      else if (/online|google|premium|enhanced/i.test(v.name)) score += 4;
      scored.push({ v, score });
    }
    return scored.sort((x, y) => y.score - x.score).map((x) => x.v);
  }

  function chosenVoice(code) {
    const list = voicesFor(code);
    const wanted = prefs.voices[code];
    return list.find((v) => v.voiceURI === wanted) || list[0] || null;
  }

  const warnedNoVoice = new Set();
  // Everything to say for one object: the main word, then each alternative.
  function sayingsOf(o) {
    return [{ text: o.translation, tag: o.id + ':0' }]
      .concat(o.alternatives.map((a, i) => ({ text: a.word, tag: o.id + ':' + (i + 1) })));
  }

  function markSpeaking(tag) {
    for (const n of document.querySelectorAll('[data-say]')) n.classList.toggle('speaking', n.dataset.say === tag);
  }

  // what: a string, or a list of { text, tag } read one after another.
  function speak(what) {
    const items = (Array.isArray(what) ? what : [{ text: what, tag: '' }]).filter((x) => x && x.text);
    if (!canSpeak || !items.length) return;
    const language = state.analysedLanguage;
    const code = codeFor(language);
    const voice = code ? chosenVoice(code) : null;
    if (!voice) {
      if (!warnedNoVoice.has(language)) {
        warnedNoVoice.add(language);
        notify(`This browser has no ${language} voice, so NameIt won't read the word aloud in the wrong accent. ` +
          'Microsoft Edge includes natural voices for most languages, or add one in Windows Settings > Time & language > Speech.');
      }
      return;
    }
    try {
      window.speechSynthesis.cancel();
      markSpeaking(null);
      items.forEach((item, i) => {
        const u = new SpeechSynthesisUtterance(item.text);
        u.voice = voice;
        u.lang = voice.lang;
        u.rate = prefs.rate;
        u.onstart = () => markSpeaking(item.tag);
        if (i === items.length - 1) u.onend = u.onerror = () => markSpeaking(null);
        window.speechSynthesis.speak(u);
      });
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------- answering aloud
  // In Object → word drill the learner can say the word instead of revealing it.
  // "Answer aloud" stays on from one object to the next until turned off.
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const listen = {
    on: false,     // the learner wants to answer aloud
    rec: null,     // the recognition session now running
    forId: null,   // the object that session is listening for
    heard: '',     // what it has heard so far
    timer: 0,      // a pause before moving on or listening again
    empty: 0,      // sessions in a row that ended without hearing a word
  };

  // Leading articles that may be left off when answering ("taza" for "la taza").
  const ARTICLES = new Set(['el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'le', 'l', 'les', 'une', 'des',
    'der', 'die', 'das', 'den', 'dem', 'ein', 'eine', 'einen', 'il', 'lo', 'gli', 'uno', 'o', 'a', 'os', 'as', 'um',
    'uma', 'de', 'het', 'een', 'en', 'ett', 'the', 'an']);
  // Scripts written without spaces between words.
  const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

  // Compare spoken and written words: no case, punctuation or Latin accents, and katakana read as hiragana.
  function normSpeech(s) {
    return String(s || '').toLowerCase()
      .normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC')
      .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
      .replace(/[\p{P}\p{S}]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function editDistance(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  // The accepted answers for an object: the word and each alternative, with and without the article.
  function acceptedForms(o) {
    const forms = new Set();
    for (const w of [o.translation].concat(o.alternatives.map((a) => a.word))) {
      const n = normSpeech(w);
      if (!n) continue;
      forms.add(n);
      const parts = n.split(' ');
      if (parts.length > 1 && ARTICLES.has(parts[0])) forms.add(parts.slice(1).join(' '));
    }
    return [...forms];
  }

  // Did the learner say one of the accepted answers? Allows a few extra words around it
  // ("es la taza") and, for longer words, a letter or two of mishearing.
  function saidMatches(said, o) {
    const t = normSpeech(said);
    if (!t) return false;
    for (const f of acceptedForms(o)) {
      if (UNSPACED.test(f)) {
        if (t.replace(/ /g, '').includes(f.replace(/ /g, ''))) return true;
        continue;
      }
      if ((' ' + t + ' ').includes(' ' + f + ' ')) return true;
      if (f.length >= 5 && editDistance(t, f) <= (f.length >= 9 ? 2 : 1)) return true;
    }
    return false;
  }

  function listenWanted() {
    return listen.on && drilling() && state.dir === 'recall' && state.view === 'results' &&
      state.current !== null && !state.revealed && !allKnown();
  }

  function renderMic() {
    const show = !!Recognition && state.view === 'results' && drilling() && state.dir === 'recall';
    micBtn.hidden = !show;
    micBtn.setAttribute('aria-pressed', String(listen.on));
    micBtn.classList.toggle('live', !!listen.rec);
    micLabel.textContent = listen.on ? 'Stop listening' : 'Answer aloud';
  }

  function updateListenLine() {
    const line = card.querySelector('.listen-line');
    if (!line) return;
    line.classList.toggle('live', !!listen.rec);
    line.textContent = listen.heard ? `“${listen.heard}”`
      : listen.rec ? 'Listening… say the word.'
      : listen.timer ? '' : 'Starting the microphone…';
    applyLang(line, state.analysedLanguage);
  }

  function toggleListening() {
    if (!Recognition) return;
    listen.on = !listen.on;
    listen.empty = 0;
    if (listen.on && drilling() && state.dir === 'recall' && state.current === null && !state.revealed) {
      next(); // nothing chosen yet: start with a random object
      return;
    }
    if (listen.on) state.feedback = null;
    updateAll();
  }

  function stopRecognition() {
    const r = listen.rec;
    if (!r) return;
    r.nameitStopped = true;
    try { r.abort(); } catch (e) { /* already ended */ }
  }

  // Start, stop or switch the microphone to match what's on screen.
  function syncListening() {
    renderMic();
    if (!listenWanted()) { stopRecognition(); return; }
    if (listen.timer) return;
    if (listen.rec) {
      if (listen.forId !== state.current) stopRecognition(); // it restarts for the new object when it ends
      return;
    }
    startRecognition();
  }

  function stopListeningWith(message) {
    listen.on = false;
    stopRecognition();
    if (message) notify(message);
    renderMic();
    updateListenLine();
  }

  function startRecognition() {
    const language = state.analysedLanguage;
    const code = codeFor(language);
    if (!code) {
      stopListeningWith(`NameIt can only listen for the languages in its list, not ${language}.`);
      updateAll();
      return;
    }
    // Listen for the same regional variety as the chosen voice.
    const voice = canSpeak ? chosenVoice(code) : null;
    const rec = new Recognition();
    rec.lang = (voice && String(voice.lang).replace('_', '-')) || code;
    rec.interimResults = true;
    rec.maxAlternatives = 5;
    rec.continuous = false;
    const id = state.current;
    let gotFinal = false;
    listen.rec = rec;
    listen.forId = id;
    listen.heard = '';

    rec.onstart = updateListenLine;
    rec.onresult = (e) => {
      if (listen.rec !== rec) return;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          gotFinal = true;
          judge(id, Array.from(r, (a) => a.transcript));
          return;
        }
        interim += r[0].transcript;
      }
      listen.heard = interim.trim();
      updateListenLine();
    };
    rec.onerror = (e) => {
      if (listen.rec !== rec || rec.nameitStopped || e.error === 'aborted') return;
      if (e.error === 'no-speech') {
        listen.on = false;
        state.feedback = { ok: false, text: "Didn't hear anything. Press Answer aloud (M) to try again." };
        updateAll();
        return;
      }
      const messages = {
        'not-allowed': 'NameIt is not allowed to use the microphone. Allow it with the icon at the left of the address bar, then press Answer aloud again.',
        'service-not-allowed': 'This browser does not allow speech recognition on this page.',
        'audio-capture': 'No microphone was found.',
        'network': "Speech recognition couldn't reach its online service. It works in Chrome and Edge when online; Brave and Firefox don't provide it.",
        'language-not-supported': `This browser can't recognise ${language} speech.`,
      };
      stopListeningWith(messages[e.error] || `Speech recognition stopped (${e.error}).`);
    };
    rec.onend = () => {
      if (listen.rec !== rec) return;
      listen.rec = null;
      if (!gotFinal && !rec.nameitStopped && listen.on && ++listen.empty >= 3) {
        // Heard noise but never a word, several times running: stop rather than loop.
        listen.on = false;
        state.feedback = { ok: false, text: "Couldn't make out a word. Press Answer aloud (M) to try again." };
        updateAll();
        return;
      }
      updateListenLine();
      if (!listen.timer) syncListening();
    };

    try {
      rec.start();
    } catch (e) {
      listen.rec = null;
      stopListeningWith('The microphone could not be started.');
      return;
    }
    renderMic();
    updateListenLine();
  }

  // A final answer came in for object id: move on if it's right, otherwise listen again.
  function judge(id, transcripts) {
    if (state.current !== id || state.revealed || !drilling()) return;
    const o = state.objects[id];
    listen.empty = 0;
    listen.heard = '';
    const heard = String(transcripts[0] || '').trim();
    const said = transcripts.find((t) => saidMatches(t, o));
    stopRecognition();
    if (said !== undefined) {
      o.status = 'known';
      state.revealed = true;
      state.advancing = true;
      state.feedback = { ok: true, text: 'Correct!' };
      flash(o, 'right');
      listen.timer = setTimeout(() => {
        listen.timer = 0;
        if (state.advancing && state.current === id) next(); else syncListening();
      }, 1200);
    } else {
      flash(o, 'wrong');
      state.feedback = { ok: false, text: heard ? `Heard “${heard}”. Not quite, try again.` : 'Not quite, try again.' };
      listen.timer = setTimeout(() => {
        listen.timer = 0;
        syncListening();
      }, 900);
    }
    updateAll();
  }

  // ---------------------------------------------------------------- settings
  const PREFS_KEY = 'nameit.prefs';
  const PREF_DEFAULTS = { line: 55, fill: 4, rate: 0.9, shape: 'lasso' };
  const prefs = Object.assign({}, PREF_DEFAULTS, { voices: {} });
  try {
    const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      for (const k of ['line', 'fill', 'rate']) if (Number.isFinite(saved[k])) prefs[k] = saved[k];
      if (saved.shape === 'lasso' || saved.shape === 'box') prefs.shape = saved.shape;
      if (saved.voices && typeof saved.voices === 'object') prefs.voices = saved.voices;
    }
  } catch (e) { /* ignore */ }

  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) { /* ignore */ }
  }

  function applyPrefs() {
    const root = document.documentElement.style;
    root.setProperty('--box-line', prefs.line + '%');
    root.setProperty('--box-fill', prefs.fill + '%');
    root.setProperty('--box-fill-known', (prefs.fill + 10) + '%');
    root.setProperty('--box-ring', String(Math.round(prefs.line * 0.55) / 100));
    document.documentElement.classList.toggle('traced', prefs.shape === 'lasso');
    $('setShape').value = prefs.shape;
    $('setLine').value = prefs.line; $('setLineOut').textContent = prefs.line + '%';
    $('setFill').value = prefs.fill; $('setFillOut').textContent = prefs.fill + '%';
    $('setRate').value = prefs.rate; $('setRateOut').textContent = prefs.rate.toFixed(2) + 'x';
  }

  function settingsLanguage() {
    return state.analysedLanguage || getLanguage();
  }

  function refreshVoiceUi() {
    const sel = $('setVoice');
    const note = $('voiceNote');
    if (!sel) return;
    const language = settingsLanguage();
    const code = codeFor(language);
    const list = voicesFor(code);
    sel.textContent = '';
    if (!canSpeak) {
      sel.disabled = true;
      note.textContent = 'This browser cannot read words aloud.';
      return;
    }
    if (!list.length) {
      sel.disabled = true;
      sel.appendChild(new Option('No voice available', ''));
      note.textContent = language
        ? `No ${language} voice is installed in this browser. Microsoft Edge includes natural voices for most languages, or add one in Windows Settings > Time & language > Speech.`
        : 'Pick a language to choose a voice.';
      return;
    }
    sel.disabled = false;
    const current = chosenVoice(code);
    for (const v of list) {
      const opt = new Option(`${v.name} (${v.lang})`, v.voiceURI);
      if (current && v.voiceURI === current.voiceURI) opt.selected = true;
      sel.appendChild(opt);
    }
    note.textContent = `${list.length} ${language} voice${list.length === 1 ? '' : 's'} available. The best match is chosen automatically.`;
  }

  function initSettings() {
    const btn = $('settingsBtn');
    const panel = $('settingsPanel');
    // The panel is fixed-position and placed under the button, kept inside the window,
    // because the header wraps on narrow screens and can put the button at the far left.
    const place = () => {
      if (panel.hidden) return;
      const r = btn.getBoundingClientRect();
      const margin = 12;
      const w = panel.offsetWidth;
      const left = Math.max(margin, Math.min(r.right - w, window.innerWidth - w - margin));
      panel.style.left = left + 'px';
      panel.style.top = (r.bottom + 8) + 'px';
      panel.style.maxHeight = Math.max(160, window.innerHeight - r.bottom - 8 - margin) + 'px';
    };
    const setOpen = (open) => {
      panel.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      if (open) { refreshVoiceUi(); place(); }
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, { passive: true });
    btn.addEventListener('click', () => setOpen(panel.hidden));
    document.addEventListener('pointerdown', (e) => {
      if (!panel.hidden && !e.target.closest('.settings')) setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !panel.hidden) { setOpen(false); btn.focus(); }
    });

    $('setShape').addEventListener('change', (e) => {
      prefs.shape = e.target.value === 'box' ? 'box' : 'lasso';
      applyPrefs(); savePrefs(); updateTooltip();
    });
    $('setLine').addEventListener('input',(e) => { prefs.line = Number(e.target.value); applyPrefs(); savePrefs(); });
    $('setFill').addEventListener('input', (e) => { prefs.fill = Number(e.target.value); applyPrefs(); savePrefs(); });
    $('setRate').addEventListener('input', (e) => { prefs.rate = Number(e.target.value); applyPrefs(); savePrefs(); });
    $('setVoice').addEventListener('change', (e) => {
      const code = codeFor(settingsLanguage());
      if (!code) return;
      prefs.voices[code] = e.target.value;
      savePrefs();
      const sample = state.objects && state.objects[0];
      if (sample && state.analysedLanguage) speak(sample.translation);
    });
    $('setReset').addEventListener('click', () => {
      Object.assign(prefs, PREF_DEFAULTS, { voices: {} });
      applyPrefs(); savePrefs(); refreshVoiceUi();
    });

    applyPrefs();
    if (canSpeak) {
      loadVoices();
      // Chrome fills the voice list asynchronously.
      window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    }
  }

  // ---------------------------------------------------------------- wiring
  function wire() {
    initSettings();
    initZoom();
    $('pickBtn').addEventListener('click', () => fileInput.click());
    $('dzPick').addEventListener('click', () => fileInput.click());
    $('wordsBtn').addEventListener('click', () => openWordsDialog());
    $('dzWords').addEventListener('click', () => openWordsDialog());
    $('wordsText').addEventListener('input', updateWordsCount);
    $('wordsCancel').addEventListener('click', () => $('wordsDialog').close());
    $('wordsForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const { words, error } = parseWordList($('wordsText').value);
      if (error) { updateWordsCount(); return; }
      $('wordsDialog').close();
      setWords(words);
    });
    // Ctrl+Enter in the list translates, as in most multi-line forms.
    $('wordsText').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('wordsForm').requestSubmit(); }
    });
    fileInput.addEventListener('change', () => {
      const f = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (f) loadFile(f);
    });

    if (DEMO !== null) {
      $('demoBadge').hidden = false;
      const sb = $('sampleBtn');
      sb.hidden = false;
      sb.addEventListener('click', () => setImage(makeSampleImage()));
    }

    langSel.addEventListener('change', onLanguageChanged);
    langOther.addEventListener('change', onLanguageChanged);
    langOther.addEventListener('input', saveLanguage);

    modeSeg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-mode]');
      if (b) setMode(b.dataset.mode);
    });
    dirSeg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-dir]');
      if (b) setDir(b.dataset.dir);
    });
    nextBtn.addEventListener('click', next);
    resetBtn.addEventListener('click', resetDrill);
    $('relabelBtn').addEventListener('click', () => analyze(true));

    // clicking empty image area un-pins
    overlay.addEventListener('click', () => {
      if (!drilling() && state.pinned !== null) { state.pinned = null; updateAll(); }
    });

    // drag and drop anywhere
    let depth = 0;
    const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
    window.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      document.body.classList.add('dragging');
    });
    window.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });
    window.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) document.body.classList.remove('dragging');
    });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      document.body.classList.remove('dragging');
      const files = Array.from(e.dataTransfer.files || []);
      const f = files.find((x) => String(x.type).startsWith('image/')) || files[0];
      if (f) loadFile(f);
    });

    // paste
    document.addEventListener('paste', (e) => {
      const items = (e.clipboardData && e.clipboardData.items) || [];
      for (const it of items) {
        if (it.kind === 'file' && String(it.type).startsWith('image/')) {
          e.preventDefault();
          loadFile(it.getAsFile());
          return;
        }
      }
      // Text pasted outside any text field starts a word list with it.
      const t = e.target;
      const editable = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      const text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
      if (!editable && text.trim() && !$('wordsDialog').open) {
        e.preventDefault();
        openWordsDialog(text);
      }
    });

    micBtn.addEventListener('click', toggleListening);

    // keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      const tag = t && t.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
      if (e.key === 'Escape') {
        if (!drilling() && state.pinned !== null) { state.pinned = null; updateAll(); }
        return;
      }
      if (state.image && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const onBox = t && t.classList && t.classList.contains('box');
        if (e.key === '+' || e.key === '=') { zoomStep(1.5); e.preventDefault(); return; }
        if (e.key === '-' || e.key === '_') { zoomStep(1 / 1.5); e.preventDefault(); return; }
        if (e.key === '0') { resetZoom(true); e.preventDefault(); return; }
        const pan = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (pan && view.s > 1.001 && !onBox) {
          view.cx += pan[0] * 0.15 / view.s;
          view.cy += pan[1] * 0.15 / view.s;
          animateNext();
          applyZoom();
          e.preventDefault();
          return;
        }
      }
      if (state.view !== 'results' || !drilling()) return;
      switch (e.key) {
        case ' ':
          if (tag === 'BUTTON' || (t && t.classList && t.classList.contains('box'))) return;
          if (doReveal()) e.preventDefault();
          break;
        case '1': grade('again'); break;
        case '2': grade('known'); break;
        case 'n': case 'N': next(); break;
        case 'm': case 'M': if (Recognition && state.dir === 'recall') toggleListening(); break;
        default: break;
      }
    });

    // keep the image fitted and the tooltip aligned on resize
    const refit = () => { fitImage(); updateTooltip(); };
    if (typeof ResizeObserver === 'function') new ResizeObserver(refit).observe(stage);
    window.addEventListener('resize', refit);
  }

  // ---------------------------------------------------------------- go
  buildLanguageSelect();
  wire();
  updateAll();
  // the model list decides which saved labels apply, so load it before restoring
  loadModels().then(restoreLast);
})();
