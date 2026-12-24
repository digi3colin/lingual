import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

globalThis.pinyinPro = createRequire(import.meta.url)('pinyin-pro');
const { syllables, withTone, isCantonese } = await import('../public/grade.js');
const { track, gradeTones } = await import('../public/pitch.js');

const RATE = 48000;
const GLIDES = { 1: [240, 240], 2: [170, 230], 3: [165, 125], 4: [280, 150], level: [170, 170] };

/** Buzzing voice that glides through each pair of frequencies, with gaps between. */
function voice(tones) {
  const gap = new Array(RATE * 0.08).fill(0);
  const out = new Array(RATE * 0.3).fill(0);
  let phase = 0;
  for (const tone of tones) {
    const [from, to] = GLIDES[tone];
    const n = RATE * 0.28;
    for (let i = 0; i < n; i++) {
      phase += (2 * Math.PI * from * (to / from) ** (i / n)) / RATE;
      const fade = Math.min(1, i / 500, (n - i) / 500);
      out.push(0.2 * fade * (Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase)));
    }
    out.push(...gap);
  }
  return Float32Array.from(out, (x) => x + (Math.random() - 0.5) * 0.002);
}
const judge = (text, tones) =>
  gradeTones(syllables(text), track(voice(tones), RATE)).map((r) => (r.status === 'ok' ? 'ok' : r.heardTone));

test('the right tones pass', () => {
  assert.deepEqual(judge('再见', [4, 4]), ['ok', 'ok']);
  assert.deepEqual(judge('北京', [3, 1]), ['ok', 'ok']);
  assert.deepEqual(judge('吃糖', [1, 2]), ['ok', 'ok']);
  assert.deepEqual(judge('你好', [2, 3]), ['ok', 'ok']); // sandhi
});
test('a wrong tone is caught and named', () => {
  assert.deepEqual(judge('北京', [3, 4]), ['ok', 4]);
  assert.deepEqual(judge('吃糖', [1, 4]), ['ok', 4]);
});
test('level tones, as in a Cantonese reading, fail falling-tone words', () => {
  assert.ok(judge('再见', ['level', 'level']).every((r) => r !== 'ok'));
});
test('silence gives no verdict', () => {
  assert.equal(gradeTones(syllables('你好'), track(new Float32Array(RATE), RATE)), null);
  assert.equal(gradeTones(syllables('你好'), track(new Float32Array(10), RATE)), null);
});
test('tone marks go on the right vowel', () => {
  assert.deepEqual(
    [['hao', 3], ['gui', 4], ['liu', 2], ['lü', 4], ['dou', 1], ['xue', 2], ['ma', 0], ['zhuang', 1]].map((a) => withTone(...a)),
    ['hǎo', 'guì', 'liú', 'lǜ', 'dōu', 'xué', 'ma', 'zhuāng'],
  );
});
test('written Cantonese is recognised, Putonghua is not flagged', async () => {
  assert.ok(isCantonese('我唔知道') && isCantonese('佢哋喺度'));
  const { DECKS } = await import('../public/phrases.js');
  assert.ok(DECKS.every((d) => d.phrases.every(([t]) => !isCantonese(t))));
});
