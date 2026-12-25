import test from 'node:test';
import assert from 'node:assert/strict';
import { putonghuaVoices } from '../public/voices.js';

const v = (name, lang) => ({ name, lang });
const names = (...list) => putonghuaVoices(list).map((x) => x.name);

test('mainland voices come before Taiwan ones, Cantonese never appears', () => {
  assert.deepEqual(
    names(v('Sinji', 'zh-HK'), v('Meijia', 'zh-TW'), v('Eddy', 'zh-CN'), v('Tingting', 'zh-CN'), v('Samantha', 'en-US')),
    ['Tingting', 'Eddy', 'Meijia'],
  );
});
test('Cantonese is refused however the phone labels it', () => {
  assert.deepEqual(names(
    v('a', 'yue-HK'), v('b', 'yue'), v('c', 'zh_HK'), v('d', 'zh-Hant-HK'), v('e', 'zh_HK_#Hant'), v('f', 'zho-HKG'),
    v('g', 'zh-MO'), v('Google 粤語（香港）', 'zh-CN'), v('Chinese (Hong Kong)', 'zh-CN'), v('h', 'zh'),
  ), []);
});
test('Putonghua is accepted however the phone labels it', () => {
  const langs = ['zh-CN', 'zh_CN', 'zh_CN_#Hans', 'zh-Hans-CN', 'cmn-CN', 'cmn-Hans-CN', 'cmn', 'zho-CHN'];
  assert.equal(names(...langs.map((l) => v(l, l))).length, langs.length);
});
