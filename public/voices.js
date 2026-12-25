// Picks which of the phone's voices may read the phrases aloud.

const CANTONESE = /^(yue|zh[-_](\w+[-_])?(HK|MO)|zho[-_]HKG)/i;
const CANTONESE_NAME = /cantonese|hong ?kong|sin-?ji|[粤粵]|[广廣][东東]|香港/i;
const MAINLAND = /^(zh[-_]CN|cmn([-_](\w+[-_])?CN)?($|[-_]#)|cmn[-_]Hans|zh[-_]Hans|zho[-_]CHN)/i;
const TAIWAN = /^(zh[-_]TW|cmn([-_]\w+)?[-_]TW|zh[-_]Hant[-_]TW|zho[-_]TWN)/i;
const CLEAR = /ting-?ting|google|xiaoxiao|premium|enhanced/i;

/**
 * Voices that speak Putonghua, best first: mainland voices, then Taiwan
 * Mandarin. A voice that is labelled only "zh" could be either, so it is left out.
 */
export function putonghuaVoices(voices) {
  const rank = (v) => (TAIWAN.test(v.lang) ? 2 : 0) + (CLEAR.test(v.name) ? 0 : 1);
  return voices
    .filter((v) => !CANTONESE.test(v.lang) && !CANTONESE_NAME.test(v.name)
      && (MAINLAND.test(v.lang) || TAIWAN.test(v.lang)))
    .sort((a, b) => rank(a) - rank(b));
}
