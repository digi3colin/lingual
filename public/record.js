// Records one spoken phrase and stops by itself once the speaker goes quiet.
import { track } from './pitch.js';

export const canRecord = Boolean(window.isSecureContext
  && navigator.mediaDevices?.getUserMedia && window.AudioWorkletNode);

const QUIET_S = 0.9; // silence that ends the phrase
const WAIT_S = 6; // how long to wait for the first sound

const ERRORS = { NotAllowedError: 'not-allowed', NotFoundError: 'audio-capture', NotReadableError: 'audio-capture' };

/**
 * onPitch(frames) fires while speaking; onEnd({ samples, rate } | null, errorCode)
 * fires exactly once, when the microphone is released. stop() cancels.
 */
export function record({ maxSeconds, onPitch, onEnd }) {
  const context = new AudioContext(); // must be created inside the tap
  const blocks = [];
  let stream;
  let ended = false;
  let peak = -100;
  let floor = 0;
  let quiet = 0;
  let elapsed = 0;
  let live = 0;

  const end = (error = null) => {
    if (ended) return;
    ended = true;
    stream?.getTracks().forEach((t) => t.stop());
    context.close().catch(() => {});
    const spoke = !error && peak > floor + 12;
    if (!spoke) return onEnd(null, error ?? 'no-speech');
    onEnd({ samples: join(blocks), rate: context.sampleRate }, null);
  };

  const onBlock = ({ data }) => {
    if (ended) return;
    blocks.push(data);
    const seconds = data.length / context.sampleRate;
    elapsed += seconds;
    const level = 10 * Math.log10(data.reduce((a, s) => a + s * s, 0) / data.length + 1e-10);
    if (elapsed < 0.15) return; // the tap itself, and the microphone waking up
    peak = Math.max(peak, level);
    floor = Math.min(floor, level);
    const spoke = peak > floor + 12;
    quiet = level < Math.max(peak - 22, floor + 6) ? quiet + seconds : 0;
    if (blocks.length - live >= 5) {
      const frames = track(join(blocks.slice(live)), context.sampleRate);
      live = blocks.length;
      if (level > peak - 25) onPitch(frames);
    }
    if ((spoke && quiet > QUIET_S) || (!spoke && elapsed > WAIT_S) || elapsed > maxSeconds) end();
  };

  (async () => {
    try {
      // Browser voice clean-up distorts pitch, so ask for the plain signal.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (ended) return stream.getTracks().forEach((t) => t.stop());
      await context.audioWorklet.addModule('recorder-worklet.js');
      await context.resume();
      if (ended) return;
      const node = new AudioWorkletNode(context, 'recorder', { numberOfOutputs: 1 });
      node.port.onmessage = onBlock;
      context.createMediaStreamSource(stream).connect(node);
      node.connect(context.destination); // silent, but Safari needs it to run
    } catch (e) {
      end(ERRORS[e.name] ?? 'record-failed');
    }
  })();

  return { stop: () => end('stopped') };
}

function join(blocks) {
  const all = new Float32Array(blocks.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of blocks) { all.set(b, at); at += b.length; }
  return all;
}
