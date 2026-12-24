// Compares what the recogniser heard with the target phrase, syllable by syllable.
// Works on pinyin, not characters, so homophones (他/她, 在/再) count as correct.

const { pinyin, customPinyin } = globalThis.pinyinPro;

// Everyday words whose second syllable is unstressed in standard speech.
customPinyin({
  谢谢: 'xiè xie', 妈妈: 'mā ma', 爸爸: 'bà ba', 哥哥: 'gē ge', 姐姐: 'jiě jie',
  弟弟: 'dì di', 妹妹: 'mèi mei', 东西: 'dōng xi', 眼睛: 'yǎn jing', 朋友: 'péng you',
  名字: 'míng zi', 什么: 'shén me', 怎么: 'zěn me', 认识: 'rèn shi', 喜欢: 'xǐ huan',
  便宜: 'pián yi', 先生: 'xiān sheng', 学生: 'xué sheng', 时候: 'shí hou',
  地方: 'dì fang', 漂亮: 'piào liang', 休息: 'xiū xi', 知道: 'zhī dao',
  衣服: 'yī fu', 没关系: 'méi guān xi', 老实: 'lǎo shi', 不客气: 'bú kè qi',
  对不起: 'duì bu qǐ', 听不懂: 'tīng bu dǒng', 早上: 'zǎo shang', 晚上: 'wǎn shang',
});

const DIGITS = '零一二三四五六七八九';

/** Recognisers write 三十五 as "35". Turn numerals back into characters. */
export function numeralsToHanzi(text) {
  return text.replace(/\d+/g, (run) => {
    const n = Number(run);
    if (run.length > 8 || (run.length > 1 && run[0] === '0')) {
      return [...run].map((d) => DIGITS[d]).join('');
    }
    if (n === 0) return '零';
    const below10k = (v) => {
      let out = '';
      let gap = false;
      for (const [size, unit] of [[1000, '千'], [100, '百'], [10, '十'], [1, '']]) {
        const d = Math.floor(v / size) % 10;
        if (d) {
          out += (gap ? '零' : '') + DIGITS[d] + unit;
          gap = false;
        } else if (out) gap = true;
      }
      return out;
    };
    const high = Math.floor(n / 10000);
    const low = n % 10000;
    const out = (high ? below10k(high) + '万' : '')
      + (high && low && low < 1000 ? '零' : '') + below10k(low);
    return out.replace(/^一十/, '十');
  });
}

const stripTone = (p) => p.normalize('NFD').replace(/[\u0300\u0301\u0304\u030c]/g, '').normalize('NFC');

// Longest first, so "zh" is found before "z". y and w are treated as initials.
const INITIALS = ['zh', 'ch', 'sh', ...'bpmfdtnlgkhjqxrzcsyw'];

function syllable(char, py) {
  const base = stripTone(py);
  const initial = INITIALS.find((i) => base.startsWith(i)) ?? '';
  const mark = py.normalize('NFD').match(/[\u0300\u0301\u0304\u030c]/)?.[0];
  const tone = { '\u0304': 1, '\u0301': 2, '\u030c': 3, '\u0300': 4 }[mark] ?? 0;
  return { char, pinyin: py, base, initial, final: base.slice(initial.length), tone };
}

/** Text -> [{char, pinyin, base, initial, final, tone}], ignoring anything not Chinese. */
export function syllables(text) {
  return pinyin(numeralsToHanzi(text), { type: 'all' })
    .filter((s) => s.isZh)
    .map((s) => syllable(s.origin, s.pinyin));
}

const isTwo = (c) => c === '二' || c === '两';

/** 'ok' | 'tone' (right sound, wrong tone) | 'wrong' */
export function compare(target, heard, nextTarget) {
  if (target.char === heard.char) return 'ok';
  if (isTwo(target.char) && isTwo(heard.char)) return 'ok';
  if (target.base !== heard.base) return 'wrong';
  if (target.tone === heard.tone) return 'ok';
  // A third tone before another third tone is really spoken as a second tone.
  if (target.tone === 3 && heard.tone === 2 && nextTarget?.tone === 3) return 'ok';
  return 'tone';
}

function cost(verdict, t, h) {
  if (verdict === 'ok') return 0;
  if (verdict === 'tone') return 0.4;
  return t.initial === h.initial || t.final === h.final ? 0.7 : 1;
}

/**
 * Align heard syllables against the target.
 * live: the learner may still be talking, so unspoken trailing syllables are
 * 'pending' rather than 'missing'.
 */
export function grade(target, heard, { live = false } = {}) {
  const m = target.length;
  const n = heard.length;
  const verdict = (i, j) => compare(target[i], heard[j], target[i + 1]);
  const d = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) {
    for (let j = 0; j <= n; j++) {
      if (!i || !j) { d[i][j] = i + j; continue; }
      d[i][j] = Math.min(
        d[i - 1][j - 1] + cost(verdict(i - 1, j - 1), target[i - 1], heard[j - 1]),
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
      );
    }
  }

  let i = m;
  if (live) for (let k = m - 1; k >= 0; k--) if (d[k][n] < d[i][n]) i = k;

  const results = target.map(() => ({ status: live ? 'pending' : 'missing', heard: null }));
  let j = n;
  let extra = 0;
  while (i || j) {
    if (i && j) {
      const v = verdict(i - 1, j - 1);
      if (Math.abs(d[i][j] - d[i - 1][j - 1] - cost(v, target[i - 1], heard[j - 1])) < 1e-9) {
        results[--i] = { status: v, heard: heard[--j] };
        continue;
      }
    }
    if (i && Math.abs(d[i][j] - d[i - 1][j] - 1) < 1e-9) results[--i].status = 'missing';
    else { j--; extra++; }
  }
  return { results, extra };
}

// Characters used in written Cantonese and not in Putonghua.
const CANTONESE = /[唔冇佢咗嘅喺哋啲嗰嘢咁嚟攞瞓乜噉嘥]/;
export const isCantonese = (text) => CANTONESE.test(text);

/** Write a syllable with a given tone mark: ('hao', 3) -> 'hǎo'. */
export function withTone(base, tone) {
  if (!tone) return base;
  const at = /[ae]/.test(base) ? base.search(/[ae]/)
    : base.includes('ou') ? base.indexOf('o') : base.search(/[iouü](?!.*[iouü])/);
  if (at < 0) return base;
  const mark = ['', '\u0304', '\u0301', '\u030c', '\u0300'][tone];
  return (base.slice(0, at + 1) + mark + base.slice(at + 1)).normalize('NFC');
}

const TONE_HOW = [
  'light and short, with no pitch of its own',
  'high and flat, like holding a note',
  'rising, like asking “huh?”',
  'low, dipping before it rises',
  'falling sharply, like a firm “no!”',
];

const INITIAL_HOW = {
  zh: 'curl the tongue tip back, like “j” in “jerk”',
  ch: 'curl the tongue tip back and push out a puff of air',
  sh: 'curl the tongue tip back, like “sh” in “shirt”',
  r: 'like “sh” with the tongue curled back, but voiced',
  j: 'tongue tip behind the lower teeth, lips spread, no puff of air',
  q: 'like j, with a strong puff of air',
  x: 'tongue tip behind the lower teeth, smile, and hiss',
  z: 'like “ds” in “kids”',
  c: 'like “ts” in “cats”, with a puff of air',
  s: 'like “s” in “sun”, tongue flat',
  b: 'like p in “spin”: no puff of air',
  p: 'like p in “pin”: strong puff of air',
  d: 'like t in “stop”: no puff of air',
  t: 'like t in “top”: strong puff of air',
  g: 'like k in “skin”: no puff of air',
  k: 'like k in “kin”: strong puff of air',
  h: 'a rougher h, from the back of the mouth',
  l: 'tongue tip touches behind the upper teeth, air flows round the sides',
  n: 'tongue tip behind the upper teeth, air through the nose',
  f: 'upper teeth on the lower lip',
};

function finalHow({ initial, final }) {
  if (final.includes('ü') || (final.startsWith('u') && 'jqxy'.includes(initial) && initial)) {
    return 'say “ee”, then round your lips without moving the tongue';
  }
  if (final === 'i' && ['zh', 'ch', 'sh', 'r', 'z', 'c', 's'].includes(initial)) {
    return 'hold the consonant and let it buzz; this is not “ee”';
  }
  if (final.endsWith('ng')) return 'finish at the back of the mouth, as in “sing”';
  if (final.endsWith('n')) return 'finish with the tongue tip behind the upper teeth';
  return 'listen closely to the vowel and copy the mouth shape';
}

/** One sentence on what to change. */
export function advice(target, result) {
  const { heard, status } = result;
  if (status === 'missing') return 'I did not hear this one. Say it clearly.';
  if (status === 'tone') {
    return `Right sound, wrong tone. ${target.tone ? `Tone ${target.tone}` : 'Neutral tone'} is ${TONE_HOW[target.tone]}.`;
  }
  if (heard.initial !== target.initial && INITIAL_HOW[target.initial]) {
    return `Start with ${target.initial}: ${INITIAL_HOW[target.initial]}.`;
  }
  return `End with ${target.final}: ${finalHow(target)}.`;
}

/** What the voice should do, for the pitch check. spoken: tone after sandhi. */
export function toneAdvice(target, spoken, atEnd) {
  if (target.tone === 3 && spoken === 2) {
    return 'Before another third tone, this one rises, like tone 2.';
  }
  if (spoken === 3 && !atEnd) return 'Tone 3 here stays at the bottom of your voice. Do not let it rise.';
  return `Tone ${spoken} is ${TONE_HOW[spoken]}.`;
}
