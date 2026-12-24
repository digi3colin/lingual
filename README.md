# Lingual

A phone web app for practising spoken Mandarin. Read a phrase aloud; wrong
syllables are circled while you speak, with what was heard, how to fix it, and
the correct pronunciation played back.

Plain HTML, vanilla JavaScript and Tailwind CSS. No server code.

## Run

```bash
npm install
npm run build   # copies pinyin-pro and builds public/styles.css
npm start       # http://localhost:5173
npm test
```

`public/` is the whole site and can go on any static host.

## Use it on a phone

Browsers only allow the microphone over HTTPS. With `npm start` running, open a
temporary public HTTPS address and visit it on the phone:

```bash
cloudflared tunnel --url http://localhost:5173
```

Use Safari on iPhone (Dictation must be on) or Chrome on Android. Speech
recognition needs an internet connection.

## How it judges you

Each phrase has two checks, and counts as correct once both pass.

**Words.** The browser's speech recogniser, set to Putonghua, returns
characters. `public/grade.js` converts them to pinyin and compares them with the
target, so homophones count as right. Recognisers guess the most likely words,
so this check can forgive a small tone or accent mistake.

**Tones.** `public/record.js` records the phrase and `public/pitch.js` measures
its pitch on the phone, divides it into syllables, and compares each with the
movement its tone should have. Nothing is uploaded. It allows for third-tone
changes, and does not judge neutral tones. It hears pitch only, not which words
were said.

The two run one after the other because phones do not reliably share the
microphone between speech recognition and recording.

**Putonghua only.** Cantonese characters in the recognised or pasted text are
refused, a Cantonese voice is never used for playback, and Cantonese readings
usually fail one of the two checks. There is no dedicated language detector, so
a phrase that sounds alike in both can still pass.

Add phrases in `public/phrases.js`, or paste your own text in the app.
