# PDF Convert

Convert, compress, flatten and export PDFs — change PDF version, rasterize pages, and set standards — all locally in your browser.

**Live:** https://jctansg.github.io/pdfconvert/

## Features
- Multiple compression modes: smart image recompression, lossless repack, rasterize at 150/300 DPI
- Change PDF version header (1.4 / 1.7 / keep original)
- Approximate PDF/A-1b, PDF/A-2b, PDF/A-3b output
- Flatten AcroForm fields into permanent content
- Detects and displays each file's PDF version and standard (PDF/A, PDF/X, PDF/UA…)
- Page thumbnails via PDF.js; multiple files download as a ZIP (JSZip, local)
- Light/dark theme, share button, works offline (PWA)

## Requirements
- Node.js `>=22.23.4`
- npm

## Commands
Run these from the project root:

```sh
npm install
npm run dev       # local dev server at localhost:4321/pdfconvert/
npm run build     # production build into dist/
npm run preview   # preview dist/ locally
npm run astro ... # run Astro CLI commands
```

The deployable site is the `dist/` directory. It is deployed at `https://jctansg.github.io/pdfconvert/`, so `astro.config.mjs` sets `site` and `base`.

## Languages
English lives at `/`; the other eleven languages get their own routes (`/zh/`, `/hi/`, `/es/`, `/fr/`, `/id/`, `/pt/`, `/ru/`, `/ar/`, `/ja/`, `/ko/`, `/vi/`). `vn` is the internal code; it maps to the ISO `vi` prefix. Pick a language in the topbar to switch. Arabic renders right-to-left.

## How it works
- Runs entirely in the browser; no backend, files never leave your device
- PDFs are parsed and rebuilt with pdf-lib and rendered with PDF.js; rasterization uses jsPDF + canvas — all via CDN scripts
- No API keys required

## Project structure
```text
src/
├── pageComponents/   Page body (PdfConvert.astro), including the CDN library scripts
├── layouts/          Base HTML document and head metadata
├── lib/              i18n dictionaries, locale helpers, SEO, sitemap
├── pages/            Routes (/ and /[locale]/), 404 and sitemap.xml endpoint
├── scripts/          Application logic (app.js)
├── styles/           Global CSS
├── data/             Per-language head copy and JSON-LD metadata
└── content.js        Site identity and canonical URL
public/
├── icon.svg
├── og-image.png
├── manifest.webmanifest
└── sw.js             Service worker (PWA offline cache)
```

All twelve routes share one page component, one stylesheet and the same two ES modules; changing tool logic or a translation is a single-file edit that takes effect on every language.

## Updating content
- Site identity and canonical URL: `SITE` in `src/content.js`
- Languages and URL prefixes: `src/lib/locales.js`
- Translations: `STR` in `src/lib/i18n.js`
- Per-language head copy and JSON-LD metadata: `SEO` and `JSONLD` in `src/data/seo.js`
- Page copy and markup: `src/pageComponents/PdfConvert.astro`
- Tool logic: `src/scripts/app.js`

## Deployment
1. Run `npm run build`.
2. Upload the contents of `dist/` to the static host.
3. Confirm `SITE.url` in `src/content.js` and `base` in `astro.config.mjs` match the final public URL.

## License
MIT
