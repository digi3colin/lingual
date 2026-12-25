// Thin wrappers over the browser's speech recognition and speech synthesis.

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canListen = Boolean(Recognition) && window.isSecureContext;
const synth = window.speechSynthesis;

const isMandarin = (v) => /^(zh[-_]CN|cmn|zh[-_]Hans[-_]CN|zho[-_]CHN)/i.test(v.lang);
const isCantonese = (v) => /^(yue|zh[-_](Hant[-_])?(HK|MO)|zho[-_]HKG)/i.test(v.lang);
function mandarinVoice() {
  const voices = synth?.getVoices().filter(isMandarin) ?? [];
  // Apple's novelty voices also claim zh-CN; prefer the natural ones.
  return voices.find((v) => /ting-?ting|google|xiaoxiao|premium|enhanced/i.test(v.name)) ?? voices[0];
}
synth?.getVoices(); // starts loading in Chrome

/** iOS only lets a page speak later if it first spoke during a tap. */
export function unlockSpeech() {
  if (!synth) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  synth.speak(u);
}

let speakRun = 0;
let current; // keeps a reference: Chrome drops events for collected utterances
let started = false; // whether `current` is being spoken right now
let finished = null; // while `current` is queued or speaking: resolves when it is over

/**
 * Cancelling speech that is queued but not yet started (the silent unlock
 * included) jams Chrome: nothing plays again until it is restarted. So only
 * cancel what has started; anything else cancels itself in onstart.
 */
export function stopSpeaking() {
  speakRun++;
  if (started) synth.cancel();
}

/** Resolves false if the text was never spoken. */
function say(text, rate, run) {
  finished = new Promise((resolve) => {
    let heard = false;
    const u = new SpeechSynthesisUtterance(text);
    const done = (played) => {
      clearTimeout(timer);
      if (current === u) {
        started = false;
        finished = null;
      }
      resolve(played);
    };
    const timer = setTimeout(() => done(heard), 3000 + text.length * 1200);
    current = u;
    u.lang = 'zh-CN';
    const voice = mandarinVoice();
    if (voice) u.voice = voice;
    u.rate = rate;
    u.onstart = () => {
      heard = true;
      if (current === u) started = true;
      if (run !== speakRun) synth.cancel();
    };
    // Some browsers skip straight to the end without making a sound.
    u.onend = () => done(heard);
    u.onerror = (e) => done(e.error === 'canceled' || e.error === 'interrupted');
    synth.speak(u);
  });
  return finished;
}

/** Speak each text in turn. Resolves false if nothing could be played. */
export async function speak(texts, rate = 1) {
  stopSpeaking();
  if (!synth) return false;
  // With only a Cantonese voice installed the phone would use it. Stay silent.
  if (!mandarinVoice() && synth.getVoices().some(isCantonese)) return false;
  const run = speakRun;
  // No await when idle: iOS wants the first speech to happen inside the tap.
  if (finished) await finished;
  for (const text of [texts].flat()) {
    if (run !== speakRun) return true;
    const played = await say(text, rate, run);
    if (run !== speakRun) return true;
    if (!played) return false;
  }
  return true;
}

/**
 * One listening turn. onText(text, isFinal) fires as words are recognised;
 * onEnd(errorCode | null) fires exactly once, when the microphone is released.
 */
export function listen({ onText, onEnd }) {
  const rec = new Recognition();
  rec.lang = 'zh-CN';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;
  let error = null;
  let ended = false;
  let stopped = false;
  const end = () => {
    if (ended) return;
    ended = true;
    onEnd(error);
  };
  rec.onresult = (e) => {
    if (stopped) return;
    const parts = Array.from(e.results);
    // Android Chrome can mark partial results final, with a confidence of 0.
    // Those wait for onend instead, which grades whatever was heard.
    const isFinal = parts.every((r) => r.isFinal && r[0].confidence !== 0);
    onText(parts.map((r) => r[0].transcript).join(''), isFinal);
  };
  rec.onerror = (e) => { if (!stopped) error = e.error; };
  rec.onend = end;
  try {
    rec.start();
  } catch {
    error = 'start-failed';
    queueMicrotask(end);
  }
  return {
    stop() {
      if (stopped) return;
      stopped = true;
      rec.abort();
      setTimeout(end, 800); // some browsers never report the end after an abort
    },
  };
}
