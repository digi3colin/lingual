import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

globalThis.pinyinPro = createRequire(import.meta.url)('pinyin-pro');
const { grade, syllables, numeralsToHanzi, advice } = await import('../public/grade.js');
const { DECKS } = await import('../public/phrases.js');

const statuses = (t, h, live) =>
  grade(syllables(t), syllables(h), { live }).results.map((r) => r.status).join(' ');

test('exact and homophone matches are correct', () => {
  assert.equal(statuses('你好', '你好。'), 'ok ok');
  assert.equal(statuses('他在家', '她再加'), 'ok ok ok');
});
test('wrong tone is distinguished from wrong sound', () => {
  assert.equal(statuses('我想买', '我想卖'), 'ok ok tone');
  assert.equal(statuses('睡觉', '水饺'), 'tone tone');
  assert.equal(statuses('四个', '是个'), 'wrong ok');
  for (const [a, b] of [['眼睛', '眼镜'], ['眼镜', '眼睛'], ['老师', '老实'], ['老实', '老师']]) {
    assert.equal(statuses(a, b), 'ok tone');
  }
});
test('skipped and extra syllables do not shift the rest', () => {
  assert.equal(statuses('我想喝咖啡', '我喝咖啡'), 'ok missing ok ok ok');
  const g = grade(syllables('你好'), syllables('嗯你好'));
  assert.equal(g.extra, 1);
  assert.ok(g.results.every((r) => r.status === 'ok'));
});
test('live grading leaves unspoken syllables pending', () => {
  assert.equal(statuses('我想喝茶', '我想', true), 'ok ok pending pending');
  assert.equal(statuses('我想喝茶', '我像', true), 'ok tone pending pending');
  assert.equal(statuses('谢谢', '', true), 'pending pending');
  assert.equal(statuses('谢谢', ''), 'missing missing');
});
test('numerals are read as Chinese', () => {
  for (const [a, b] of [['3', '三'], ['10', '十'], ['35', '三十五'], ['105', '一百零五'],
    ['1000', '一千'], ['20000', '二万'], ['10500', '一万零五百'], ['12000', '一万二千'], ['110', '一百一十'], ['007', '零零七']]) {
    assert.equal(numeralsToHanzi(a), b);
  }
  assert.equal(statuses('两杯咖啡', '2杯咖啡'), 'ok ok ok ok');
});
test('third tone sandhi is accepted', () => {
  assert.equal(statuses('买马', '埋马'), 'ok ok');
});
test('advice names what to change', () => {
  const t = syllables('是');
  assert.match(advice(t[0], grade(t, syllables('四')).results[0]), /Start with sh/);
  assert.match(advice(t[0], grade(t, syllables('十')).results[0]), /Tone 4 is falling/);
});
test('every built-in phrase grades itself as correct', () => {
  for (const deck of DECKS) for (const p of deck.phrases) {
    const s = syllables(p[0]);
    assert.ok(s.length, p[0]);
    assert.ok(grade(s, syllables(p[0])).results.every((r) => r.status === 'ok'));
  }
});
