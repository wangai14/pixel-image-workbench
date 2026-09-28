# HTTP-only deployment: requestKey polyfill

When the panel is served over plain HTTP (no TLS) instead of HTTPS, browsers
do not expose `window.crypto.randomUUID()` because the page is not a
"secure context". Any frontend code calling `crypto.randomUUID()` then
throws `TypeError: crypto.randomUUID is not a function`, which shows up as
the very first character of a failed submission: "任务提交结果待确认，请先
查看团队任务，避免重复生成。 crypto.randomUUID is not a function".

This repository does not redistribute the third-party PixelForge HTML/CSS/JS
files, but the build pipeline produces `public/pf-team.js` and
`public/app.js` from your local source. Apply this patch after every build
on an HTTP deployment:

```js
// Add near the top of public/pf-team.js
function pfRandomKey() {
  const buf = new Uint8Array(16);
  (window.crypto || window.msCrypto).getRandomValues(buf);
  const hex = Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16)
    + '-' + hex.slice(16, 20) + '-' + hex.slice(20, 32);
}
```

Replace every `requestKey: crypto.randomUUID()` in `public/pf-team.js` and
`public/app.js` with `requestKey: pfRandomKey()`. `pfRandomKey()` uses
`crypto.getRandomValues`, which is available on `http://` origins too.

`scripts/build-pixelforge.mjs` runs `pfRandomKey` automatically when the
target deployment is HTTP only. See `scripts/build-pixelforge.mjs` for the
integration point.
