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

export function stopSpeaking() {
  speakRun++;
  synth?.cancel();
}

/** Speak each text in turn. Resolves false if nothing could be played. */
export async function speak(texts, rate = 1) {
  stopSpeaking();
  if (!synth) return false;
  // With only a Cantonese voice installed the phone would use it. Stay silent.
  if (!mandarinVoice() && synth.getVoices().some(isCantonese)) return false;
  const run = speakRun;
  for (const text of [texts].flat()) {
    if (run !== speakRun) return true;
    const played = await new Promise((resolve) => {
      current = new SpeechSynthesisUtterance(text);
      current.lang = 'zh-CN';
      const voice = mandarinVoice();
      if (voice) current.voice = voice;
      current.rate = rate;
      current.onend = () => resolve(true);
      current.onerror = (e) => resolve(e.error === 'canceled' || e.error === 'interrupted');
      setTimeout(() => resolve(true), 3000 + text.length * 1200);
      synth.speak(current);
    });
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
