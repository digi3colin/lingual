// Measures the pitch of a recording and checks each syllable against the
// movement its Putonghua tone should have. Pure functions: no browser APIs.

const HOP = 0.01; // seconds between pitch readings
const WINDOW = 0.04;
const MIN_HZ = 70;
const MAX_HZ = 480;
const SHORTEST = 8; // frames in the briefest syllable we accept
const LENGTH_WEIGHT = 5;
const POINTS = 6; // readings kept per syllable once its length is normalised

/** Average neighbouring samples to bring any device rate down to about 16 kHz. */
export function downsample(samples, rate) {
  const by = Math.max(1, Math.round(rate / 16000));
  if (by === 1) return { samples, rate };
  const out = new Float32Array(Math.floor(samples.length / by));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    for (let k = 0; k < by; k++) sum += samples[i * by + k];
    out[i] = sum / by;
  }
  return { samples: out, rate: rate / by };
}

/**
 * Keep only the low harmonics. Upper ones blur when the voice slides, which
 * would hide exactly the fast falls of the fourth tone.
 */
function lowPass(samples, rate, cutoff = 600) {
  const w = (2 * Math.PI * cutoff) / rate;
  const alpha = Math.sin(w) / Math.SQRT2;
  const cos = Math.cos(w);
  const a0 = 1 + alpha;
  const b1 = (1 - cos) / a0;
  const [a1, a2] = [(-2 * cos) / a0, (1 - alpha) / a0];
  let x = samples;
  for (let pass = 0; pass < 2; pass++) {
    const y = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) {
      y[i] = (b1 / 2) * (x[i] + 2 * (x[i - 1] ?? 0) + (x[i - 2] ?? 0))
        - a1 * (y[i - 1] ?? 0) - a2 * (y[i - 2] ?? 0);
    }
    x = y;
  }
  return x;
}

/** YIN pitch detector for one window. Returns Hz, or 0 when there is no clear pitch. */
export function pitchAt(x, start, rate) {
  const size = Math.floor(WINDOW * rate * 0.6);
  const maxLag = Math.floor(rate / MIN_HZ);
  const minLag = Math.floor(rate / MAX_HZ);
  if (start < 0 || start + size + maxLag >= x.length) return 0;
  const d = new Float32Array(maxLag + 1);
  let running = 0;
  d[0] = 1;
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = start; i < start + size; i++) {
      const diff = x[i] - x[i + lag];
      sum += diff * diff;
    }
    running += sum;
    d[lag] = running ? (sum * lag) / running : 1;
  }
  let best = 0;
  for (let lag = minLag; lag < maxLag; lag++) {
    if (d[lag] < 0.2) {
      while (lag + 1 < maxLag && d[lag + 1] < d[lag]) lag++;
      best = lag;
      break;
    }
  }
  if (!best) {
    // A fast slide never repeats exactly; accept the closest match if it is fair.
    best = minLag;
    for (let lag = minLag; lag < maxLag; lag++) if (d[lag] < d[best]) best = lag;
    if (d[best] > 0.35 || best === minLag) return 0;
  }
  const [a, b, c] = [d[best - 1], d[best], d[best + 1]];
  const bend = a - 2 * b + c;
  return rate / (best + (bend ? (0.5 * (a - c)) / bend : 0));
}

const semitones = (hz) => 12 * Math.log2(hz / 100);
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

/** Recording -> [{ level (dB), pitch (semitones or null) }], one entry per 10 ms. */
export function track(input, inputRate) {
  const { samples, rate } = downsample(input, inputRate);
  const low = lowPass(samples, rate);
  const hop = Math.round(HOP * rate);
  const size = Math.round(WINDOW * rate * 0.6);
  const frames = [];
  for (let at = 0; at + size < samples.length; at += hop) {
    let sum = 0;
    for (let i = at; i < at + size; i++) sum += samples[i] * samples[i];
    frames.push({ at, level: 10 * Math.log10(sum / size + 1e-10), pitch: null });
  }
  if (!frames.length) return frames;
  const loudest = Math.max(...frames.map((f) => f.level));
  for (const f of frames) {
    if (f.level < loudest - 32 || f.level < -75) continue;
    const hz = pitchAt(low, f.at, rate);
    if (hz) f.pitch = semitones(hz);
  }
  // Drop octave slips and stray readings far from their neighbours.
  const centre = median(frames.filter((f) => f.pitch !== null).map((f) => f.pitch)) ?? 0;
  const raw = frames.map((f) => f.pitch);
  frames.forEach((f, i) => {
    if (raw[i] === null) return;
    const near = raw.slice(Math.max(0, i - 3), i + 4).filter((p) => p !== null);
    f.pitch = near.length < 3 || Math.abs(raw[i] - centre) > 14 ? null : median(near);
  });
  return frames;
}

/**
 * Split the speech into `count` syllables. Boundaries fall where the sound dips
 * (consonants), balanced against syllables being of roughly similar length.
 */
export function segment(frames, count) {
  const loudest = Math.max(...frames.map((f) => f.level));
  const noise = [...frames].sort((a, b) => a.level - b.level)[Math.floor(frames.length * 0.05)].level;
  const cut = Math.max(loudest - 30, noise < loudest - 15 ? noise + 8 : -Infinity);
  // Ignore clicks: speech has to last for most of 80 ms.
  const loud = frames.map((f) => f.level > cut);
  const lasts = (list) => list.filter(Boolean).length >= 5;
  const first = loud.findIndex((on, i) => on && lasts(loud.slice(i, i + 8)));
  const lastIndex = loud.findLastIndex((on, i) => on && lasts(loud.slice(Math.max(0, i - 7), i + 1)));
  const n = lastIndex - first + 1;
  if (first < 0 || n < count * (SHORTEST + 1)) return null;
  const smooth = (i) => mean(frames.slice(Math.max(0, i - 1), i + 2).map((f) => f.level));
  const dip = (k) => {
    const i = first + k;
    const around = Math.min(
      Math.max(...frames.slice(Math.max(0, i - 12), i + 1).map((f) => f.level)),
      Math.max(...frames.slice(i, i + 13).map((f) => f.level)),
    );
    const depth = Math.min(15, Math.max(0, around - smooth(i)));
    return -depth / 5 - (frames[i].pitch === null ? 1 : 0);
  };
  const usual = n / count;
  const lengthCost = (len) => LENGTH_WEIGHT * Math.log(len / usual) ** 2;
  const dips = Array.from({ length: n }, (_, k) => dip(k));
  let best = Array.from({ length: n + 1 }, (_, e) => (e >= SHORTEST ? lengthCost(e) : Infinity));
  const from = [];
  for (let s = 1; s < count; s++) {
    const next = new Array(n + 1).fill(Infinity);
    const back = new Array(n + 1).fill(0);
    for (let e = (s + 1) * SHORTEST; e <= n; e++) {
      for (let b = s * SHORTEST; b <= e - SHORTEST; b++) {
        const c = best[b] + dips[b] + lengthCost(e - b);
        if (c < next[e]) { next[e] = c; back[e] = b; }
      }
    }
    from.push(back);
    best = next;
  }
  const cuts = [n];
  for (let s = count - 2; s >= 0; s--) cuts.unshift(from[s][cuts[0]]);
  return cuts.map((end, i) => ({ start: first + (i ? cuts[i - 1] : 0), end: first + end }));
}

/** The voiced part of a syllable as POINTS evenly spaced pitch readings. */
export function contour(frames, { start, end }) {
  const voiced = frames.slice(start, end).flatMap((f, i) => (f.pitch === null ? [] : [{ i, p: f.pitch }]));
  if (voiced.length < 5) return null;
  // The edges are pulled about by neighbouring consonants.
  const core = voiced.slice(Math.floor(voiced.length * 0.15), Math.ceil(voiced.length * 0.95));
  return Array.from({ length: POINTS }, (_, k) => {
    const lo = Math.floor((k * core.length) / POINTS);
    const hi = Math.max(lo + 1, Math.floor(((k + 1) * core.length) / POINTS));
    return mean(core.slice(lo, hi).map((v) => v.p));
  });
}

// Expected pitch in semitones around the speaker's own middle, as it moves
// through the syllable. Third tone only dips fully at the end of a phrase.
const SHAPES = {
  1: [[3.5, 3.5, 3.5, 3.5, 3.2, 3]],
  2: [[-2, -2, -1.5, -0.5, 1, 2], [-4.5, -4.5, -4, -3, -1.5, -0.5], [0, 0.5, 1, 1.8, 2.5, 3]],
  3: [[-3, -4.5, -5.5, -6, -6, -5], [-3, -5, -6, -5, -3, 0]],
  '3 mid': [[0.5, -0.5, -2, -3, -3.2, -3.2], [-3, -4, -4.5, -4.5, -4.5, -4]],
  4: [[6, 5.5, 4, 2, 0, -1.5], [2, 1.5, 0, -2.5, -4.5, -6]],
};
const DRIFT = 2.5; // voices sink this much from the start to the end of a phrase
const HEIGHT_WEIGHT = 0.4;
const MARGIN = 1.0; // how much better another tone must fit before we object
// In running speech a fourth tone often starts low and looks like a third.
const MARGIN_4_AS_3 = 1.3;
const LEAST_FALL = 2.5; // semitones a fourth tone must drop, whatever else fits

export const shapesFor = (tone, atEnd) => SHAPES[tone === 3 && !atEnd ? '3 mid' : tone];

/** How far a contour is from a tone, in semitones: its movement, then its height. */
function distance(points, tone, atEnd) {
  return Math.min(...shapesFor(tone, atEnd).map((shape) => {
    const height = mean(points) - mean(shape);
    const moved = Math.sqrt(mean(points.map((p, i) => (p - shape[i] - height) ** 2)));
    return moved + HEIGHT_WEIGHT * Math.abs(height);
  }));
}

/** The tones as actually spoken: a third tone before a third tone rises. */
export function spokenTones(target) {
  return target.map((s, i) => (s.tone === 3 && target[i + 1]?.tone === 3 ? 2 : s.tone));
}

/**
 * Judge a recording against the target syllables.
 * Returns null when the speech can't be divided up, otherwise one result per
 * syllable: { status: 'ok' | 'tone' | 'unclear', heardTone, points }.
 */
export function gradeTones(target, frames) {
  const parts = frames.length ? segment(frames, target.length) : null;
  if (!parts) return null;
  const want = spokenTones(target);
  const n = target.length;
  const raw = parts.map((part) => contour(frames, part));
  if (!raw.some(Boolean)) return null;
  const level = raw.map((c, i) => c?.map((p) => p + (n > 1 ? DRIFT * (i / (n - 1) - 0.5) : 0)));
  // Where this speaker's middle must be if the tones were right.
  const gaps = level.flatMap((c, i) => (c && want[i]
    ? [mean(c) - mean(shapesFor(want[i], i === n - 1)[0])] : []));
  const middle = gaps.length ? median(gaps) : mean(level.filter(Boolean).flat());
  return target.map((syl, i) => {
    if (!level[i]) return { status: want[i] ? 'unclear' : 'ok', heardTone: null, points: null };
    const points = level[i].map((p) => p - middle);
    if (!want[i]) return { status: 'ok', heardTone: 0, points };
    const fits = [1, 2, 3, 4].map((tone) => ({ tone, d: distance(points, tone, i === n - 1) }));
    let own = fits[want[i] - 1].d;
    // Spoken slowly, a third tone may stay low before another third tone.
    if (want[i] !== syl.tone) own = Math.min(own, fits[2].d);
    const best = fits.reduce((a, b) => (b.d < a.d ? b : a));
    if (want[i] === 4 && Math.max(...points.slice(0, 3)) - Math.min(...points.slice(3)) < LEAST_FALL) {
      return { status: 'tone', heardTone: best.tone === 4 ? 1 : best.tone, points };
    }
    const wrong = own - best.d > (want[i] === 4 && best.tone === 3 ? MARGIN_4_AS_3 : MARGIN);
    return { status: wrong ? 'tone' : 'ok', heardTone: wrong ? best.tone : want[i], points };
  });
}
