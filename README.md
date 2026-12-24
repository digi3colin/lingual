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

The browser's speech recogniser returns characters. `public/grade.js` converts
them to pinyin and compares them with the target, so homophones count as right.

Recognisers guess the most likely words. They can silently forgive a small tone
or accent mistake, and can mishear correct speech, most often on single
syllables. "Correct" means a listener would understand you, not that every tone
was perfect.

Add phrases in `public/phrases.js`, or paste your own text in the app.
