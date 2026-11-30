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

## Languages
English, 中文, हिन्दी, Español, Français, Bahasa Indonesia, Português, Русский, العربية, 日本語, 한국어, Tiếng Việt — pick a language in the topbar.

## How it works
- Runs entirely in the browser; no backend, files never leave your device
- PDFs are parsed and rebuilt with pdf-lib and rendered with PDF.js; rasterization uses jsPDF + canvas — all via CDN scripts
- No API keys required

## Run locally
Any static server from the repo root or this folder:
```bash
python3 -m http.server 8000
# → http://localhost:8000/pdfconvert/index.html
```

## Structure
```
pdfconvert/
├── index.html … vn.html   # one page per language
├── style.css              # all styles
├── app.js                 # application logic (ES module)
├── i18n.js                # dictionaries + t()/applyStaticI18n()
├── sw.js                  # service worker (PWA offline cache)
├── manifest.webmanifest   # PWA manifest
└── icon.svg / og-image.png
```

## License
MIT
