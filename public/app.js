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
    { id: 0, english: 'desk', translation: 'el escritorio', romanization: '', box: { x: 0.05, y: 0.55, w: 0.9, h: 0.4 } },
    { id: 1, english: 'coffee mug', translation: 'la taza', romanization: '', box: { x: 0.12, y: 0.4, w: 0.15, h: 0.18 } },
    { id: 2, english: 'laptop', translation: 'el portátil', romanization: '', box: { x: 0.35, y: 0.3, w: 0.35, h: 0.3 } },
    { id: 3, english: 'plant', translation: 'la planta', romanization: 'la plan-ta', box: { x: 0.75, y: 0.1, w: 0.18, h: 0.4 } },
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

  // ---------------------------------------------------------------- state
  const state = {
    image: null,          // { dataUrl, base64, width, height }
    objects: [],          // normalised objects + DOM refs + status
    view: 'empty',        // empty | loading | error | none | results
    error: '',
    analysedLanguage: '',
    mode: 'explore',      // explore | drill
    dir: 'recall',        // recall | find
    hover: null,
    pinned: null,
    current: null,        // recall: object being quizzed
    revealed: false,
    target: null,         // find: object whose word is shown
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

  function setImage(image) {
    state.image = image;
    img.src = image.dataUrl;
    resetObjects();
    fitImage();
    analyze();
  }

  function fitImage() {
    if (!state.image) return;
    const availW = stage.clientWidth || 600;
    const maxH = Math.max(260, window.innerHeight * 0.72);
    const scale = Math.min(1, availW / state.image.width, maxH / state.image.height);
    imgwrap.style.width = Math.max(1, Math.floor(state.image.width * scale)) + 'px';
  }

  // ---------------------------------------------------------------- analysis
  function resetObjects() {
    state.objects = [];
    state.hover = state.pinned = state.current = state.target = null;
    state.revealed = false;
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
    if (state.view === 'loading') {
      box.append(el('div', 'spinner'));
      box.append(el('h2', '', 'Finding objects…'));
      const sub = el('p', '', 'This usually takes 10 to 40 seconds.');
      box.append(sub);
      const t = el('p', '', '0s');
      box.append(t);
      const started = Date.now();
      state.elapsedTimer = setInterval(() => { t.textContent = Math.round((Date.now() - started) / 1000) + 's'; }, 1000);
    } else {
      const isErr = state.view === 'error';
      box.append(el('h2', '', isErr ? 'Something went wrong' : 'No objects found'));
      box.append(el('p', '', isErr ? state.error : 'Try a different picture, or one with clearer, larger objects.'));
      const row = el('div', 'btn-row');
      const retry = el('button', 'btn primary', 'Try again');
      retry.type = 'button';
      retry.addEventListener('click', analyze);
      const other = el('button', 'btn', 'Choose another image');
      other.type = 'button';
      other.addEventListener('click', () => fileInput.click());
      row.append(retry, other);
      box.append(row);
      requestAnimationFrame(() => retry.focus({ preventScroll: true }));
    }
    veil.append(box);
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
        box: { x, y, w, h },
        area: w * h,
        status: 'unseen',
      });
    }
    return out;
  }

  async function requestObjects(language, signal) {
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
        body: JSON.stringify({ image: state.image.base64, mediaType: 'image/jpeg', language }),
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

  async function analyze() {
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
      b.addEventListener('mouseenter', () => setHover(o.id));
      b.addEventListener('mouseleave', () => setHover(null));
      b.addEventListener('focus', () => setHover(o.id));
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

  function speakerButton(text) {
    const b = el('button', 'speak');
    b.type = 'button';
    b.setAttribute('aria-label', 'Pronounce');
    b.title = 'Pronounce';
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';
    b.addEventListener('click', () => speak(text));
    return b;
  }

  function wordBlock(o, withEnglish) {
    const wrap = el('div', 'word');
    const main = el('div', 'word-main');
    const tr = el('div', 'w-tr', o.translation);
    applyLang(tr, state.analysedLanguage);
    main.append(tr, speakerButton(o.translation));
    wrap.append(main);
    if (o.romanization) wrap.append(el('div', 'w-rom', o.romanization));
    if (withEnglish) wrap.append(el('div', 'w-en', o.english));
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
        card.append(primaryButton('Reveal (Space)', 'primary block', doReveal, true));
      } else {
        card.append(wordBlock(state.objects[state.current], true));
        const g = el('div', 'grade');
        g.append(primaryButton('Again (1)', 'again', () => grade('again'), false));
        g.append(primaryButton('Got it (2)', 'good', () => grade('known'), true));
        card.append(g);
      }
    } else if (state.target !== null) {
      card.append(el('div', 'prompt', 'Click the object that matches:'));
      card.append(wordBlock(state.objects[state.target], false));
    }

    if (state.feedback) {
      const f = el('div', 'feedback ' + (state.feedback.ok ? 'ok' : 'bad'), state.feedback.text);
      card.append(f);
    }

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
    tooltip.append(el('div', 'tt-en', o.english));
    tooltip.hidden = false;

    const W = imgwrap.clientWidth, H = imgwrap.clientHeight;
    const tw = tooltip.offsetWidth, th = tooltip.offsetHeight;
    const bx = o.box.x * W, by = o.box.y * H, bw = o.box.w * W, bh = o.box.h * H;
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
    if (!drilling()) {
      state.pinned = id;
      speak(o.translation);
      updateAll();
      return;
    }
    if (allKnown()) return;
    if (state.dir === 'recall') {
      state.current = id;
      state.revealed = false;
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
    if (!drilling() || state.dir !== 'recall' || state.current === null || !state.revealed) return;
    const o = state.objects[state.current];
    o.status = status;
    state.current = null;
    state.revealed = false;
    state.feedback = status === 'known'
      ? { ok: true, text: `Got it: ${o.translation}` }
      : { ok: false, text: 'Marked for another try. Pick an object or press Next.' };
    updateAll();
  }

  function next() {
    if (!drilling() || state.view !== 'results') return;
    state.feedback = null;
    if (state.dir === 'recall') {
      state.current = chooseNext(state.current);
      state.revealed = false;
    } else {
      state.target = chooseNext(state.target);
    }
    updateAll();
  }

  function resetDrill() {
    for (const o of state.objects) o.status = 'unseen';
    state.current = null;
    state.revealed = false;
    state.feedback = null;
    state.target = state.dir === 'find' ? chooseNext(null) : null;
    updateAll();
  }

  function setMode(mode) {
    if (state.mode === mode) return;
    state.mode = mode;
    state.pinned = null;
    state.current = null;
    state.revealed = false;
    state.feedback = null;
    state.target = mode === 'drill' && state.dir === 'find' ? chooseNext(null) : null;
    updateAll();
  }

  function setDir(dir) {
    if (state.dir === dir) return;
    state.dir = dir;
    state.current = null;
    state.revealed = false;
    state.feedback = null;
    state.target = dir === 'find' ? chooseNext(null) : null;
    updateAll();
  }

  // ---------------------------------------------------------------- speech
  const canSpeak = 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';
  if (!canSpeak) document.documentElement.classList.add('no-speech');

  function speak(text) {
    if (!canSpeak || !text) return;
    const code = codeFor(state.analysedLanguage);
    if (!code) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = code;
      window.speechSynthesis.speak(u);
    } catch (e) { /* ignore */ }
  }

  // ---------------------------------------------------------------- wiring
  function wire() {
    $('pickBtn').addEventListener('click', () => fileInput.click());
    $('dzPick').addEventListener('click', () => fileInput.click());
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
    });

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
      if (state.view !== 'results' || !drilling()) return;
      switch (e.key) {
        case ' ':
          if (tag === 'BUTTON' || (t && t.classList && t.classList.contains('box'))) return;
          if (doReveal()) e.preventDefault();
          break;
        case '1': grade('again'); break;
        case '2': grade('known'); break;
        case 'n': case 'N': next(); break;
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
})();
