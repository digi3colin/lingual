import { DECKS } from './phrases.js';
import { syllables, grade, advice, toneAdvice, withTone, isCantonese } from './grade.js';
import { canListen, listen, speak, stopSpeaking, unlockSpeech, voices, chosenVoice, preferVoice, onVoicesChange } from './speech.js';
import { canRecord, record } from './record.js';
import { track, gradeTones, spokenTones, shapesFor } from './pitch.js';

const $ = (id) => document.getElementById(id);

// How long a mistake must stand before we interrupt. Recognisers revise their
// first guess, so reacting with no delay would flag syllables that were fine.
const SETTLE_MS = 700;

/* ---------- saved state ---------- */

const load = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(`lingual.${key}`)) ?? fallback; } catch { return fallback; }
};
const save = (key, value) => {
  try { localStorage.setItem(`lingual.${key}`, JSON.stringify(value)); } catch { /* private mode */ }
};

const settings = { strict: true, pinyin: true, autoplay: true, ...load('settings', {}) };
const scores = load('scores', {}); // phrase -> 'ok' | 'miss', from the Words check
const toneScores = load('toneScores', {}); // the same, from the Tones check
let mine = load('mine', []);
let last = load('last', { deck: DECKS[0].id, index: 0 });

/* ---------- practice state ---------- */

let deck;
let index = 0;
let target = [];
let results = [];
let tab = canListen || !canRecord ? 'words' : 'tones'; // the check the learner picked
let step = tab; // the check on screen: Words leads on to Tones
let livePitch = [];
let phase = 'idle'; // idle | listening | right | wrong | message
let heardText = '';
let message = '';
let turn = null;

const MEANINGS = new Map(DECKS.flatMap((d) => d.phrases));

const mastered = (t) => scores[t] === 'ok' && (!canRecord || toneScores[t] === 'ok');
const missed = (t) => scores[t] === 'miss' || toneScores[t] === 'miss';

function getDeck(id) {
  if (id === 'mine') return { id, name: 'My phrases', phrases: mine.map((t) => [t, '']) };
  if (id === 'missed') {
    const phrases = [...new Set([...Object.keys(scores), ...Object.keys(toneScores)])].filter(missed).map((t) => [t, MEANINGS.get(t) ?? '']);
    return { id, name: 'To review', note: 'Phrases you missed last time', phrases };
  }
  return DECKS.find((d) => d.id === id);
}

function openDeck(id, at = 0) {
  const next = getDeck(id);
  deck = next?.phrases.length ? next : DECKS[0];
  show(at);
}

function show(i) {
  endTurn();
  stopSpeaking();
  const count = deck.phrases.length;
  index = ((i % count) + count) % count;
  target = syllables(deck.phrases[index][0]);
  step = tab;
  reset();
  last = { deck: deck.id, index };
  save('last', last);
  render();
}

function reset() {
  results = target.map(() => ({ status: 'pending', heard: null }));
  phase = 'idle';
  heardText = message = '';
  livePitch = [];
}

const passes = (r) => r.status === 'ok' || (r.status === 'tone' && step === 'words' && !settings.strict);
const isMistake = (r) => r.status !== 'pending' && !passes(r);
/** Nearly everything wrong at once: another language, not a slip. */
function notPutonghua() {
  const judged = results.filter((r, i) => (step === 'words' ? r.heard : target[i].tone));
  const wrong = judged.filter((r) => r.status === (step === 'words' ? 'wrong' : 'tone')).length;
  return wrong >= 2 && wrong >= judged.length * (step === 'words' ? 1 : 0.5);
}

const phraseText = () => deck.phrases[index][0];

/* ---------- listening ---------- */

const ERRORS = {
  'no-speech': 'I didn’t hear anything. Tap the microphone and speak straight away.',
  'not-allowed': 'The microphone is blocked. Allow it for this site in your browser settings, then try again.',
  'service-not-allowed': 'Speech recognition is turned off. On iPhone, turn on Dictation in Settings › General › Keyboard and use Safari.',
  'audio-capture': 'No microphone was found. Check that another app isn’t using it.',
  'record-failed': 'The recording didn’t start. Close other apps that use the microphone and try again.',
  network: 'Speech recognition needs the internet. Check your connection and try again.',
  'language-not-supported': 'This browser can’t recognise Mandarin. Try Chrome on Android or Safari on iPhone.',
};

function endTurn() {
  if (!turn) return;
  clearTimeout(turn.timer);
  turn.cancelled = true;
  turn.mic.stop();
  turn = null;
}

function startWords() {
  stopSpeaking();
  reset();
  phase = 'listening';
  const me = { timer: 0, settled: false, cancelled: false };
  turn = me;

  const settle = () => {
    if (me.settled || me.cancelled) return;
    me.settled = true;
    clearTimeout(me.timer);
    const heard = syllables(heardText);
    if (isCantonese(heardText)) {
      phase = 'message';
      message = 'That sounded like Cantonese. Say it in Putonghua.';
    } else if (!heard.length) {
      phase = 'message';
      message = `I heard “${heardText}”, which isn’t Putonghua. Try once more.`;
    } else {
      // Stopped early on a mistake: what comes after it was never judged.
      const live = grade(target, heard, { live: true }).results;
      results = live.some(isMistake) ? live : grade(target, heard).results;
      const right = results.every(passes);
      phase = right ? 'right' : 'wrong';
      scores[phraseText()] = right ? 'ok' : 'miss';
      save('scores', scores);
      if (!right) navigator.vibrate?.(120);
    }
    render();
    me.mic.stop();
  };

  me.mic = listen({
    onText(text, isFinal) {
      if (me.settled || me.cancelled) return;
      heardText = text;
      results = grade(target, syllables(text), { live: true }).results;
      clearTimeout(me.timer);
      if (isFinal || results.every((r) => r.status === 'ok')) return settle();
      if (results.some(isMistake)) me.timer = setTimeout(settle, SETTLE_MS);
      render();
    },
    onEnd(error) {
      if (me.cancelled) return;
      if (!me.settled && heardText) settle();
      clearTimeout(me.timer);
      turn = null;
      if (phase === 'listening') {
        phase = 'message';
        message = ERRORS[error] ?? ERRORS['no-speech'];
      }
      render();
      // Only speak once the microphone is free, or it hears the correction.
      if (phase === 'wrong' && settings.autoplay) playCorrection();
    },
  });
  render();
}

/** Tones check: record the phrase, then measure the pitch of each syllable. */
function startTones() {
  stopSpeaking();
  reset();
  phase = 'listening';
  const me = { timer: 0, cancelled: false };
  turn = me;
  me.mic = record({
    maxSeconds: 5 + target.length,
    onPitch(frames) {
      if (me.cancelled) return;
      livePitch.push(...frames.map((f) => f.pitch));
      render();
    },
    onEnd(sound, error) {
      if (me.cancelled) return;
      turn = null;
      if (sound) judgeTones(gradeTones(target, track(sound.samples, sound.rate)));
      else {
        phase = 'message';
        message = ERRORS[error] ?? ERRORS['record-failed'];
      }
      render();
      if (phase === 'wrong' && settings.autoplay) playCorrection();
    },
  });
  render();
}

function judgeTones(measured) {
  if (!measured) {
    phase = 'message';
    message = `I couldn’t pick out ${target.length} syllable${target.length > 1 ? 's' : ''}. Say it slowly, close to the phone.`;
    return;
  }
  results = measured.map((r, i) => ({
    ...r,
    heard: r.heardTone === null ? null : { pinyin: withTone(target[i].base, r.heardTone) },
  }));
  if (results.some((r) => r.status === 'tone')) phase = 'wrong';
  else if (results.some((r) => r.status === 'unclear')) {
    phase = 'message';
    message = `I couldn’t measure ${target.filter((_, i) => results[i].status === 'unclear').map((t) => t.pinyin).join(', ')}. Hold each syllable a little longer.`;
    return;
  } else phase = 'right';
  toneScores[phraseText()] = phase === 'right' ? 'ok' : 'miss';
  save('toneScores', toneScores);
  if (phase === 'wrong') navigator.vibrate?.(120);
}

function choose(next) {
  endTurn();
  stopSpeaking();
  step = next;
  reset();
  render();
}

/* ---------- playback ---------- */

async function play(texts, rate) {
  endTurn();
  if (phase === 'listening') reset();
  render();
  const outcome = await speak(texts, rate);
  if (outcome === 'ok') { if (canListen) $('notice').hidden = true; return; }
  $('notice').textContent = outcome === 'no-voice'
    ? 'This phone has no Putonghua voice, so nothing was played. Add one, then reload. iPhone: search Settings for “Voices” and add Chinese (China mainland). Android: search Settings for “Text-to-speech” and install Chinese (China).'
    : 'Your phone couldn’t play the voice. Check that the sound is on, or choose another voice in Settings.';
  $('notice').hidden = false;
}

/** A lone character can be read differently from how it sounds in this phrase. */
function audioFor(i) {
  const alone = syllables(target[i].char)[0];
  return alone.pinyin === target[i].pinyin ? target[i].char : phraseText();
}

function playCorrection() {
  const wrong = results.flatMap((r, i) => (isMistake(r) ? [audioFor(i)] : []));
  const singles = wrong.length <= 2 ? wrong.filter((t) => t !== phraseText()) : [];
  play([...singles, phraseText()], 0.7);
}

/* ---------- rendering ---------- */

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((c) => c != null));
  return node;
}

function svg(viewBox, className, inner) {
  const holder = document.createElement('template');
  holder.innerHTML = `<svg viewBox="${viewBox}" class="${className}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  return holder.content.firstChild;
}

// The pitch each tone follows, drawn on the usual five-level scale.
const CONTOURS = [
  '<circle cx="20" cy="9" r="2" fill="currentColor"/>',
  '<path d="M6 3h28"/>', '<path d="M7 13 33 3"/>', '<path d="M6 9q8 9 15 5T34 4"/>', '<path d="M7 3l26 12"/>',
];

const LOOK = {
  pending: ['text-ink', 'border-rule', ''],
  ok: ['text-leaf', 'border-leaf', 'correct'],
  tone: ['text-amber', 'border-amber', 'wrong tone'],
  wrong: ['text-pen', 'border-rule', 'wrong sound'],
  missing: ['text-muted', 'border-rule border-dashed', 'not heard'],
  unclear: ['text-muted', 'border-rule border-dashed', 'not clear'],
};

function cell(syl, r, i) {
  const [text, border, spoken] = LOOK[r.status];
  const n = target.length;
  const size = n <= 2 ? 'size-28 text-7xl' : n <= 4 ? 'size-[4.75rem] text-5xl' : 'size-16 text-[2.5rem]';
  const box = el('span', `tian relative grid place-items-center rounded-sm border-2 font-hanzi leading-none ${size} ${border}`, syl.char);
  box.lang = 'zh-CN';
  if (isMistake(r) && r.heard) {
    box.append(svg('0 0 100 100', `absolute -inset-2 ${text}`,
      '<path class="pen-ring" pathLength="100" stroke-width="4" d="M70 9C38-2 5 20 6 52s32 45 58 40 34-34 28-56S66 4 44 9"/>'));
  }
  const button = el('button', `flex flex-col items-center gap-0.5 ${text}`,
    settings.pinyin ? svg('0 0 40 18', 'h-4 w-9', `<g stroke-width="2.5">${CONTOURS[syl.tone]}</g>`) : null,
    settings.pinyin ? el('span', 'mb-1 text-base font-medium', syl.pinyin) : null,
    box);
  button.type = 'button';
  button.setAttribute('aria-label', `${syl.char} ${settings.pinyin ? syl.pinyin : ''} ${spoken}. Hear it`);
  button.onclick = () => play(audioFor(i), 0.7);
  return button;
}

function fixRow(i) {
  const t = target[i];
  const r = results[i];
  const said = r.heard
    ? el('span', 'text-muted', 'you said ', el('b', `font-semibold ${LOOK[r.status][0]}`, r.heard.pinyin))
    : el('span', 'text-muted', 'not heard');
  const row = el('button', 'flex w-full items-start gap-3 py-3 text-left',
    svg('0 0 24 24', 'mt-0.5 size-6 shrink-0 text-leaf', '<path stroke-width="1.8" d="M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 0 1 0 6"/>'),
    el('span', 'min-w-0',
      el('span', 'flex flex-wrap items-baseline gap-x-2', el('b', 'text-lg font-semibold', `${t.char} ${t.pinyin}`), said),
      el('span', 'block text-sm text-pretty', step === 'words' ? advice(t, r) : toneAdvice(t, spokenTones(target)[i], i === target.length - 1))));
  row.type = 'button';
  row.onclick = () => play(audioFor(i), 0.7);
  return el('li', '', row);
}

const Y = (semitone) => 50 - Math.max(-9, Math.min(9, semitone)) * 5;
const line = (points, x0, width) => points
  .map((p, k) => `${k ? 'L' : 'M'}${(x0 + (width * k) / (points.length - 1)).toFixed(1)} ${Y(p).toFixed(1)}`).join('');

/** Wide pale stroke: the tone to aim for. Thin stroke on top: the learner's voice. */
function pitchChart() {
  const n = target.length;
  const W = 340;
  const col = W / n;
  const pad = Math.min(14, col * 0.15);
  let inner = '';
  spokenTones(target).forEach((tone, i) => {
    const x = i * col;
    if (i) inner += `<path class="text-rule" stroke-dasharray="3 4" d="M${x} 4V96"/>`;
    if (phase !== 'listening' && tone) {
      inner += `<path class="text-rule" stroke-width="10" d="${line(shapesFor(tone, i === n - 1)[0], x + pad, col - 2 * pad)}"/>`;
    }
    const r = results[i];
    if (r.points) inner += `<path class="${LOOK[r.status][0]}" stroke-width="3" d="${line(r.points, x + pad, col - 2 * pad)}"/>`;
  });
  if (phase === 'listening') {
    const heard = livePitch.filter((p) => p !== null).sort((a, b) => a - b);
    const middle = heard[heard.length >> 1] ?? 0;
    const width = Math.max(40 * n, livePitch.length);
    livePitch.forEach((p, k) => {
      if (p !== null) inner += `<circle class="text-leaf" r="1.2" fill="currentColor" cx="${((k / width) * W).toFixed(1)}" cy="${Y(p - middle).toFixed(1)}"/>`;
    });
  }
  const chart = svg(`0 0 ${W} 100`, 'w-full rounded-lg border border-rule bg-sheet', inner);
  const wrong = results.filter((r) => r.status === 'tone').length;
  chart.removeAttribute('aria-hidden');
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label', `Pitch of your voice against the target tones${results[0].points ? `: ${wrong} of ${n} differ` : ''}`);
  return chart;
}

function verdict() {
  const title = (text, colour = '') => el('p', `text-center text-xl font-semibold ${colour}`, text);
  const sub = (text) => el('p', 'mx-auto mt-1 max-w-xs text-center text-pretty text-muted', text);
  if (phase === 'idle') {
    if (step === 'tones') return [sub('Tap the microphone and say it slowly. Your pitch should follow the wide strokes.')];
    return canListen ? [sub('Tap the microphone and read it aloud in Putonghua.')] : [];
  }
  if (phase === 'listening') return [title('Listening…'), sub(heardText || 'Speak Putonghua now')];
  if (phase === 'message') return [sub(message)];
  if (phase === 'right' && step === 'tones') {
    return [title('Tones correct!', 'text-leaf'), sub('Your voice followed every tone. Tap Next to go on.')];
  }
  if (phase === 'right' && canRecord && toneScores[phraseText()] !== 'ok') {
    const go = el('button', 'mx-auto mt-4 block min-h-12 rounded-lg bg-leaf px-6 font-semibold text-on-leaf', 'Now check your tones');
    go.onclick = () => choose('tones');
    return [title('Words correct!', 'text-leaf'), go];
  }
  if (phase === 'right') {
    const off = results.some((r) => r.status === 'tone');
    return [title('Correct!', 'text-leaf'), sub(off ? 'Check the tone on the amber syllables.' : 'Every syllable was clear. Tap Next to go on.')];
  }
  const rows = results.flatMap((r, i) => (isMistake(r) ? [fixRow(i)] : []));
  const foreign = notPutonghua();
  return [
    title(foreign ? 'That didn’t match Putonghua.' : 'Not quite. Listen, then try again.', 'text-pen'),
    foreign ? sub('Cantonese and other Chinese languages aren’t accepted. Listen, then copy the Putonghua.') : null,
    el('ul', 'mt-2 divide-y divide-rule/50', ...rows),
  ].filter(Boolean);
}

function render() {
  $('deck-name').textContent = deck.name;
  $('position').textContent = `${index + 1} of ${deck.phrases.length}`;
  $('meaning').textContent = deck.phrases[index][1];
  $('phrase').replaceChildren(...target.map((s, i) => cell(s, results[i], i)));
  $('verdict').replaceChildren(...verdict());
  $('chart').replaceChildren(...(step === 'tones' ? [pitchChart()] : []));
  $('checks').hidden = !canRecord;
  for (const b of $('checks').children) {
    b.setAttribute('aria-pressed', String(b.value === step));
    b.disabled = b.value === 'words' && !canListen;
  }

  const listening = phase === 'listening';
  const finished = phase === 'right' && mastered(phraseText());
  const mic = $('mic');
  mic.disabled = step === 'words' ? !canListen : !canRecord;
  mic.classList.toggle('pulse', listening);
  mic.classList.toggle('bg-pen', listening);
  mic.classList.toggle('bg-leaf', !listening);
  mic.setAttribute('aria-label', listening ? 'Stop listening' : 'Speak');
  $('next').classList.toggle('bg-leaf', finished);
  $('next').classList.toggle('text-on-leaf', finished);
}

/* ---------- decks and settings ---------- */

function renderDecks() {
  const row = (d) => {
    const done = d.phrases.filter(([t]) => mastered(t)).length;
    const button = el('button', 'flex min-h-14 flex-1 items-center justify-between gap-4 py-2 text-left',
      el('span', '', el('span', 'block font-medium', d.name), d.note ? el('span', 'block text-sm text-muted', d.note) : null),
      el('span', 'text-sm whitespace-nowrap text-muted tabular-nums',
        d.id === 'missed' ? `${d.phrases.length}` : `${done} of ${d.phrases.length} correct`));
    if (d.id === deck.id) button.setAttribute('aria-current', 'true');
    button.onclick = () => { $('decks').close(); openDeck(d.id); };
    const li = el('li', `flex items-center gap-3 ${d.id === deck.id ? 'text-leaf' : ''}`, button);
    if (d.id === 'mine') {
      const clear = el('button', 'min-h-11 px-2 text-sm font-medium text-pen', 'Delete');
      clear.setAttribute('aria-label', 'Delete all my phrases');
      clear.onclick = () => {
        if (!confirm('Delete all the phrases you added?')) return;
        for (const t of mine) if (!MEANINGS.has(t)) { delete scores[t]; delete toneScores[t]; }
        mine = [];
        save('mine', mine);
        save('scores', scores);
        save('toneScores', toneScores);
        if (deck.id === 'mine' || deck.id === 'missed') openDeck(DECKS[0].id);
        renderDecks();
      };
      li.append(clear);
    }
    return li;
  };
  const all = [...DECKS, getDeck('missed'), getDeck('mine')].filter((d) => d.phrases.length);
  $('deck-list').replaceChildren(...all.map(row));
}

/** Break pasted text into pieces short enough to say in one breath. */
function splitText(text) {
  return text.split(/[。！？!?；;\n]+/)
    .flatMap((s) => (syllables(s).length > 14 ? s.split(/[，,、：:]+/) : [s]))
    .map((s) => s.trim())
    .filter((s) => syllables(s).length);
}

for (const [opener, id] of [['open-decks', 'decks'], ['open-settings', 'settings']]) {
  $(opener).onclick = () => {
    if (phase === 'listening') { endTurn(); reset(); render(); }
    if (id === 'decks') renderDecks();
    else renderVoices();
    $(id).showModal();
  };
  // A tap on the dialog element itself, outside its padding box, is the backdrop.
  $(id).addEventListener('click', (e) => {
    if (e.target === $(id) && e.clientY < $(id).getBoundingClientRect().top) $(id).close();
  });
}

$('add-text').oninput = () => $('add-text').setCustomValidity('');
$('add-form').onsubmit = (e) => {
  e.preventDefault();
  const text = $('add-text').value;
  const added = splitText(text);
  if (!added.length || isCantonese(text)) {
    $('add-text').setCustomValidity(added.length
      ? 'This looks like written Cantonese. Enter Putonghua text.' : 'Enter some Chinese characters first.');
    $('add-text').reportValidity();
    return;
  }
  mine = [...new Set([...mine, ...added])];
  save('mine', mine);
  $('add-text').value = '';
  $('decks').close();
  openDeck('mine', mine.indexOf(added[0]));
};

function renderVoices() {
  const list = voices();
  $('voice').replaceChildren(...(list.length ? list : [null]).map((v) => {
    const option = el('option', '', v ? `${v.name.replace(/ \(.*/, '')} (${/TW/i.test(v.lang) ? 'Taiwan' : 'China mainland'})` : 'No Putonghua voice found');
    option.value = v?.voiceURI ?? '';
    return option;
  }));
  $('voice').disabled = !list.length;
  $('voice').value = chosenVoice()?.voiceURI ?? '';
}
preferVoice(settings.voice);
renderVoices();
onVoicesChange(renderVoices);
$('voice').onchange = () => {
  settings.voice = $('voice').value;
  save('settings', settings);
  preferVoice(settings.voice);
  play(phraseText(), 0.95);
};

for (const box of $('settings').querySelectorAll('input')) {
  box.checked = settings[box.name];
  box.onchange = () => {
    settings[box.name] = box.checked;
    save('settings', settings);
    if (box.name === 'strict') reset(); // the old verdict no longer applies
    render();
  };
}

/* ---------- controls ---------- */

document.addEventListener('click', unlockSpeech, { once: true, capture: true });
$('mic').onclick = () => {
  if (phase !== 'listening') return step === 'words' ? startWords() : startTones();
  endTurn();
  reset();
  render();
};
for (const b of $('checks').children) b.onclick = () => { tab = b.value; choose(tab); };
$('hear').onclick = () => play(phraseText(), 0.95);
$('slow').onclick = () => play(phraseText(), 0.55);
$('prev').onclick = () => show(index - 1);
$('next').onclick = () => show(index + 1);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  stopSpeaking();
  if (phase === 'listening') { endTurn(); reset(); render(); }
});

if (!canListen) {
  $('notice').textContent = window.isSecureContext
    ? 'This browser can’t check words. Open this page in Chrome on Android or Safari on iPhone.'
    : 'The microphone only works over a secure address. Open this page with https://.';
  $('notice').hidden = false;
}

openDeck(last.deck, last.index);
