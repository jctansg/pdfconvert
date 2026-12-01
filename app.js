/*
 * PDF Convert — application logic
 *
 * ES module importing { t, applyStaticI18n } from ./i18n.js; translates the
 * static markup on boot, then runs inside an IIFE. All user-facing strings
 * go through t().
 *
 * Storage: localStorage key 'pdfconvert:theme' (light/dark theme only).
 * Deps: pdf-lib, pdf.js (pdfjs-dist), jsPDF and JSZip — all loaded as globals
 * via CDN <script> tags (PDFLib, pdfjsLib, jspdf, JSZip).
 */

import { t, applyStaticI18n } from './i18n.js';

applyStaticI18n();

(function () {
  'use strict';
  // Pull pdf-lib's main class out of the global PDFLib object (loaded via CDN).
  const { PDFDocument } = PDFLib;
  // Tell PDF.js where to find its worker script — required for rendering pages.
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/legacy/build/pdf.worker.min.js';

  // --- Grab references to the page elements we'll need ---
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('fileInput');
  const toolbar = document.getElementById('toolbar');
  const pagesSection = document.getElementById('pagesSection');
  const fileGroups = document.getElementById('fileGroups');
  const pageCount = document.getElementById('pageCount');
  const status = document.getElementById('status');
  const statusText = document.getElementById('statusText');
  const toast = document.getElementById('toast');
  const downloadBtn = document.getElementById('downloadBtn');
  const clearBtn = document.getElementById('clearBtn');

  // Our list of loaded files. Each entry looks like:
  // { id, name, size, libDoc, pdfDoc, entries: [{pageIdx}], version, standard }
  //   libDoc  = pdf-lib document (used to build the output file)
  //   pdfDoc  = PDF.js document (used to render page previews)
  let files = [];
  let uid = 0; // counter so every uploaded file gets a unique id

  /**
   * Show a small notification toast that auto-hides after ~3s.
   * @param {string} msg - message text (already translated via t())
   */
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(toast._t); // cancel any toast timer already running
    toast._t = setTimeout(() => toast.classList.remove('show'), 3200);
  }
  /**
   * Show/hide the "working…" status pill.
   * @param {boolean} on - whether the pill is visible
   * @param {string} [text] - optional new status text; ignored when falsy
   */
  function setStatus(on, text) {
    status.classList.toggle('visible', on);
    if (text) statusText.textContent = text;
  }

  /* ---------- Upload ---------- */
  // Clicking the dropzone opens the hidden file picker.
  dropzone.addEventListener('click', () => fileInput.click());
  // Keyboard users can press Enter/Space on the dropzone to open the picker.
  dropzone.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });
  // Clear the input afterwards so choosing the same file twice still fires "change".
  fileInput.addEventListener('change', e => { addFiles(e.target.files); fileInput.value = ''; });

  // Drag-over events: highlight the dropzone. preventDefault is required —
  // without it the browser would open the dropped file instead of letting
  // our code handle it.
  ['dragenter', 'dragover'].forEach(ev => dropzone.addEventListener(ev, e => { e.preventDefault(); dropzone.classList.add('dragover'); }));
  ['dragleave', 'drop'].forEach(ev => dropzone.addEventListener(ev, e => { e.preventDefault(); dropzone.classList.remove('dragover'); }));
  dropzone.addEventListener('drop', e => { addFiles(e.dataTransfer.files); });

  /**
   * Filter a dropped/picked file list to PDFs and load each one.
   * @param {FileList|File[]} fileList - files from input or drop event
   * @returns {Promise<void>} resolves after all files are loaded and UI is redrawn
   */
  async function addFiles(fileList) {
    const pdfs = [...fileList].filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (!pdfs.length) { showToast(t('toast.noPdfs')); return; }
    // Load them one at a time so the status message stays accurate.
    for (const f of pdfs) await loadFile(f);
    renderAll(); // redraw the page list once everything is loaded
  }

  /**
   * Extract the first capture group of a regex match against an XMP string.
   * @param {string} xmp - raw XMP metadata XML
   * @param {RegExp} re - regex whose first group holds the value
   * @returns {string|null} trimmed captured value, or null on no match
   */
  function xmpGet(xmp, re) {
    const m = String(xmp).match(re);
    return m ? m[1].trim() : null;
  }

  /**
   * Detect a PDF's declared version (from the %PDF-x.y header) and claimed
   * standard (from XMP metadata: PDF/A, PDF/X, PDF/UA, PDF/VT, PDF/E).
   * XMP is self-declared — a file claiming PDF/A may not be conformant.
   * @param {ArrayBuffer} buf - raw PDF bytes (first KB is read for the header)
   * @param {PDFDocumentProxy} pdfDoc - PDF.js document for getMetadata()
   * @returns {Promise<{version:string|null, standard:string|null}>}
   */
  async function detectPdfInfo(buf, pdfDoc) {
    const info = { version: null, standard: null };
    try {
      // PDF files start with a "%PDF-x.y" comment — read the first KB and regex it.
      const head = new TextDecoder('latin1').decode(new Uint8Array(buf.slice(0, 1024)));
      const m = head.match(/%PDF-(\d+\.\d+)/);
      if (m) info.version = 'PDF ' + m[1];
    } catch (_) {}
    try {
      // XMP is XML metadata embedded in the file. pdf.js returns it via getMetadata().
      const meta = await pdfDoc.getMetadata();
      let xmp = meta && meta.metadata && meta.metadata.XMP;
      if (!xmp) return info;
      // Depending on the build, XMP may arrive as bytes — decode if needed.
      if (xmp instanceof Uint8Array) xmp = new TextDecoder().decode(xmp);
      // Look for standard identifiers: PDF/A, PDF/X, PDF/UA, PDF/VT, PDF/E.
      // XMP producers vary: each regex tries both <tag>value</tag> and
      // attribute forms (pdfaid:part="2").
      const standards = [];
      const part = xmpGet(xmp, /pdfaid:part[^>]*>(\d+)</) || xmpGet(xmp, /pdfaid:part="(\d+)"/);
      const conf = xmpGet(xmp, /pdfaid:conformance[^>]*>([A-Za-z])</) || xmpGet(xmp, /pdfaid:conformance="([A-Za-z])"/);
      if (part) standards.push(`PDF/A-${part}${conf ? conf.toLowerCase() : ''}`);
      const x = xmpGet(xmp, /pdfxid:GTS_PDFXVersion[^>]*>([^<]+)</) || xmpGet(xmp, /pdfxid:GTS_PDFXVersion="([^"]+)"/);
      if (x) standards.push(x);
      const ua = xmpGet(xmp, /pdfuaid:part[^>]*>(\d+)</) || xmpGet(xmp, /pdfuaid:part="(\d+)"/);
      if (ua) standards.push(`PDF/UA-${ua}`);
      const vt = xmpGet(xmp, /pdfvtid:PDFVTVersion[^>]*>([^<]+)</);
      if (vt) standards.push('PDF/VT ' + vt.trim());
      const e = xmpGet(xmp, /pdfe:ISO_PDFEVersion[^>]*>([^<]+)</) || xmpGet(xmp, /pdfe:ISO_PDFEVersion="([^"]+)"/);
      if (e) standards.push(e.trim());
      if (standards.length) info.standard = standards.join(' · ');
    } catch (_) {}
    return info;
  }

  /**
   * Load one PDF file: parse it with BOTH libraries (pdf-lib for editing,
   * PDF.js for rendering), detect its version/standard, and push it onto
   * the `files` array. Failures show a toast instead of throwing.
   * @param {File} file - user-supplied PDF file
   * @returns {Promise<void>}
   */
  async function loadFile(file) {
    setStatus(true, t('status.loading', { name: file.name }));
    try {
      const buf = await file.arrayBuffer(); // read the whole file into memory
      const libDoc = await PDFDocument.load(buf, { ignoreEncryption: true });
      const pdfDoc = await pdfjsLib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
      const info = await detectPdfInfo(buf, pdfDoc);

      // Create one entry per page — this app edits whole documents,
      // so every page index is included by default.
      const entries = [];
      for (let i = 0; i < pdfDoc.numPages; i++) entries.push({ pageIdx: i });
      files.push({ id: ++uid, name: file.name, size: file.size, libDoc, pdfDoc, entries, version: info.version, standard: info.standard });
    } catch (err) {
      console.error(err);
      showToast(t('toast.badPdf', { name: file.name }));
    } finally {
      setStatus(false); // finally{} runs whether load succeeded or failed
    }
  }

  /* ---------- Rendering ---------- */
  /**
   * Rebuild the whole file-list UI from scratch whenever `files` changes.
   * Simple wipe-and-recreate approach — fine for the small lists handled.
   * @returns {void}
   */
  function renderAll() {
    const hasFiles = files.length > 0;
    toolbar.classList.toggle('visible', hasFiles);
    pagesSection.classList.toggle('visible', hasFiles);
    fileGroups.innerHTML = '';

    files.forEach(f => {
      // Each uploaded file becomes a "file-group" block in the page list.
      const group = document.createElement('div');
      group.className = 'file-group';

      const fname = document.createElement('div');
      fname.className = 'fname';
      // Build the info line: "name.pdf  12 pages · 3.4 MB  PDF 1.7 · PDF/A-2b"
      const meta = [f.version, f.standard].filter(Boolean).join(' · ');
      const size = f.size ? ` · ${(f.size / 1048576).toFixed(1)} MB` : '';
      fname.innerHTML = `<span class="fname-label"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg><span>${escapeHtml(f.name)}</span></span><span class="pages-n">${t('file.pages', { n: f.entries.length })}${escapeHtml(size)}</span>${meta ? `<span class="ver-badge">${escapeHtml(meta)}</span>` : ''}`;
      // "Remove" button deletes this file from our list and redraws.
      const rm = document.createElement('button');
      rm.className = 'btn btn-danger rm-file';
      rm.type = 'button';
      rm.textContent = t('card.remove');
      rm.setAttribute('aria-label', t('card.removeAria', { name: f.name }));
      rm.onclick = () => { files = files.filter(x => x !== f); renderAll(); };
      fname.appendChild(rm);
      group.appendChild(fname);
      fileGroups.appendChild(group);
    });

    const totalPages = files.reduce((n, f) => n + f.entries.length, 0);
    pageCount.textContent = hasFiles ? `${t(files.length > 1 ? 'count.fileMany' : 'count.fileOne', { n: files.length })} · ${t('count.total', { n: totalPages })}` : '';
    downloadBtn.disabled = !hasFiles; // can't export with nothing loaded
  }

  /**
   * Escape user-controlled text before inserting it into HTML,
   * so a filename like "<img onerror=…>.pdf" can't inject markup.
   * @param {string} s - raw text (e.g. file name)
   * @returns {string} HTML-safe string
   */
  function escapeHtml(s) { return s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

  /* ---------- Export ---------- */
  /**
   * Recompress embedded JPEG image XObjects in place; text/vectors untouched.
   * Mutates `libDoc` (stream contents + image dict entries are rewritten).
   * @param {PDFDocument} libDoc - pdf-lib document to modify
   * @param {{done:number, skipped:number, errors:number, saved:number}} stats - accumulator updated in place (counts + bytes saved)
   * @returns {Promise<void>}
   */
  async function compressDocImages(libDoc, stats) {
    const MAX_DIM = 1600, QUALITY = 0.85, MIN_BYTES = 20000;
    const { PDFRawStream, PDFName, PDFNumber } = PDFLib;
    const ctx = libDoc.context;
    if (typeof ctx.enumerateIndirectObjects !== 'function') return;

    // Walk every object inside the PDF. Images are stored as "streams" —
    // chunks of bytes (often a JPEG) with a dictionary describing them.
    for (const [, obj] of ctx.enumerateIndirectObjects()) {
      try {
        if (!(obj instanceof PDFRawStream)) continue; // skip non-stream objects
        const dict = obj.dict;
        const subtype = dict.lookup(PDFName.of('Subtype'));
        if (!subtype || subtype.toString() !== '/Image') continue; // keep only images
        const filter = dict.lookup(PDFName.of('Filter'));
        // We can only safely recompress JPEGs (DCTDecode); skip everything else.
        if (!filter || filter.toString() !== '/DCTDecode') { stats.skipped++; continue; }

        const bytes = obj.getContents();
        if (!bytes || bytes.length < MIN_BYTES) { stats.skipped++; continue; } // tiny images aren't worth it

        // Decode the JPEG bytes into a bitmap so we can resize it.
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
        const w = bmp.width, h = bmp.height;
        // Skip images already smaller than our max dimension.
        if (Math.max(w, h) <= MAX_DIM) { bmp.close(); stats.skipped++; continue; }

        // Scale down proportionally so the longest side is MAX_DIM pixels.
        const scale = MAX_DIM / Math.max(w, h);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
        bmp.close();

        // Re-encode the resized image as a JPEG at our chosen quality.
        const dataUrl = canvas.toDataURL('image/jpeg', QUALITY);
        const bin = atob(dataUrl.split(',')[1]); // base64 → binary string
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        if (arr.length >= bytes.length) { stats.skipped++; continue; } // no savings

        // Replace the stream's contents and fix up its metadata dictionary
        // so the PDF still describes the image correctly.
        obj.contents = arr;
        dict.set(PDFName.of('Width'), PDFNumber.of(canvas.width));
        dict.set(PDFName.of('Height'), PDFNumber.of(canvas.height));
        dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
        dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
        dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
        dict.delete(PDFName.of('DecodeParms'));
        dict.delete(PDFName.of('Length'));
        stats.done++;
        stats.saved += bytes.length - arr.length;
      } catch (_) { stats.errors++; } // one bad image shouldn't kill the whole run
    }
  }

  /**
   * Export path #1: "lossless" copy — pdf-lib copies page objects as-is,
   * so text stays sharp vector data. Used for version change, PDF/A, flatten.
   * @param {object[]} fileList - entries from `files` ({libDoc, entries, ...})
   * @param {{flatten:boolean, pdfa:string}} opts - flatten form fields; pdfa is 'none' or a level like 'a2'
   * @returns {Promise<Uint8Array>} serialized PDF bytes
   */
  async function exportLossless(fileList, { flatten, pdfa }) {
    const out = await PDFDocument.create(); // brand-new empty PDF
    out.setProducer('pdf-toolkit (pdf-lib)');
    out.setCreator('pdf-toolkit');
    if (pdfa !== 'none') {
      // Record which PDF/A level the user asked for in the document metadata.
      // (This is a label only — it does NOT guarantee real PDF/A conformance.)
      out.setTitle(`PDF/A-${pdfa.slice(1).toUpperCase()} document`);
      out.setSubject(`Converted to PDF/A-${pdfa.slice(1).toUpperCase()} (approximate)`);
    }

    for (const f of fileList) {
      if (flatten) {
        // Flattening turns fillable form fields into static page content —
        // useful when merging forms or preventing further edits.
        try { f.libDoc.getForm().flatten(); } catch (_) {}
      }
      // Copy each selected page from the source doc into the output doc.
      for (const e of f.entries) {
        const [copied] = await out.copyPages(f.libDoc, [e.pageIdx]);
        out.addPage(copied);
      }
    }
    // Object streams = quick cleanup, no visual change, smaller file
    return out.save({ useObjectStreams: true });
  }

  /**
   * Export path #2: "raster" — render every selected page to a canvas image
   * via PDF.js and rebuild the PDF with jsPDF. Everything becomes a picture
   * (bigger, but maximum compatibility).
   * @param {object[]} fileList - entries from `files` ({pdfDoc, entries, ...})
   * @param {{dpi:number, pdfa:string}} opts - render DPI (150/300); pdfa 'none' or a level
   * @returns {Promise<Uint8Array>} serialized PDF bytes
   */
  async function exportRaster(fileList, { dpi, pdfa }) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'pt', compress: true });
    // remove the default blank A4 page; we add correctly-sized pages below
    if (typeof doc.deletePage === 'function') {
      /**
       * Current page count of the jsPDF doc — API name differs across jsPDF versions.
       * @returns {number}
       */
      const nPages = () => (doc.getNumberOfPages ? doc.getNumberOfPages() : doc.internal.getNumberOfPages());
      while (nPages() > 0) doc.deletePage(1);
    }

    for (const f of fileList) {
      for (const e of f.entries) {
        const page = await f.pdfDoc.getPage(e.pageIdx + 1); // PDF.js pages are 1-based
        const base = page.getViewport({ scale: 1 });
        const w = base.width, h = base.height;
        const scale = dpi / 72; // PDF points are 1/72 inch — scale to target DPI
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(vp.width);
        canvas.height = Math.ceil(vp.height);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff'; // white background behind transparent areas
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;

        // Turn the canvas into a JPEG and place it on a same-sized PDF page.
        const img = canvas.toDataURL('image/jpeg', 0.85);
        doc.addPage([w, h]);
        doc.addImage(img, 'JPEG', 0, 0, w, h);
      }
    }

    if (pdfa !== 'none') {
      doc.setProperties({
        title: `PDF/A-${pdfa.slice(1).toUpperCase()} document`,
        subject: `Rasterized, converted to PDF/A-${pdfa.slice(1).toUpperCase()} (approximate)`,
        creator: 'pdf-toolkit'
      });
    }
    const ab = doc.output('arraybuffer');
    return new Uint8Array(ab);
  }

  /**
   * Rewrite the "%PDF-x.y" header comment to the requested version.
   * Heads up: this only changes the label — it does not convert the file's
   * internal structure to actually match that version.
   * @param {Uint8Array} bytes - serialized PDF bytes
   * @param {string} version - target version digits, e.g. '1.7'
   * @returns {Uint8Array} bytes with the header patched, or the original bytes
   */
  function patchVersion(bytes, version) {
    const head = new TextDecoder('latin1').decode(bytes.slice(0, 32));
    const m = head.match(/%PDF-(\d\.\d)/);
    if (!m) return bytes;
    const oldVer = m[1];
    if (oldVer === version) return bytes;
    const out = bytes.slice();
    const needle = `%PDF-${oldVer}`;
    const repl = `%PDF-${version}`;
    // Scan the first 64 bytes for the "%PDF-" header marker.
    for (let i = 0; i < 64; i++) {
      if (out[i] === 0x25 /* % */ && String.fromCharCode(...out.slice(i, i + 5)) === '%PDF-') {
        const cur = String.fromCharCode(...out.slice(i + 5, i + 8));
        const enc = new TextEncoder();
        const patch = enc.encode(repl);
        // Splice the new version string in place of the old one.
        const before = out.slice(0, i + 5);
        const after = out.slice(i + 8);
        const merged = new Uint8Array(before.length + patch.length + after.length);
        merged.set(before, 0); merged.set(patch, before.length); merged.set(after, before.length + patch.length);
        return merged;
      }
    }
    return out;
  }

  /**
   * "Download" click handler: read toolbar settings, convert each loaded
   * file (raster or lossless path), then save one PDF or a zip of several.
   * @returns {Promise<void>}
   */
  downloadBtn.addEventListener('click', async () => {
    const version = document.getElementById('versionSel').value;
    const pdfa = document.getElementById('pdfaSel').value;
    const flatten = document.getElementById('flattenChk').checked;
    const compress = document.getElementById('compressSel').value;
    // "smart" = recompress images only; "raster*" = full page rendering.
    const raster = compress === 'raster150' || compress === 'raster300';

    setStatus(true, t('status.converting'));
    try {
      const results = [];
      for (const f of files) {
        setStatus(true, t('status.convertingOne', { name: f.name }));
        let bytes;
        if (raster) {
          const dpi = compress === 'raster300' ? 300 : 150;
          bytes = await exportRaster([f], { dpi, pdfa });
        } else {
          if (compress === 'smart') {
            // "Smart compress": shrink big embedded JPEGs in place first.
            const stats = { done: 0, skipped: 0, errors: 0, saved: 0 };
            await compressDocImages(f.libDoc, stats);
            if (stats.done > 0) {
              const mb = (stats.saved / 1048576).toFixed(1);
              showToast(t(stats.done > 1 ? 'toast.compressedMany' : 'toast.compressedOne', { name: f.name, n: stats.done, mb }));
            }
          }
          bytes = await exportLossless([f], { flatten, pdfa });
        }
        // Optionally rewrite the version header last.
        if (version !== 'keep') bytes = patchVersion(bytes, version);
        results.push({ name: f.name.replace(/\.pdf$/i, '') + '-edited.pdf', bytes });
      }

      /**
       * Trigger a browser download of raw bytes via a temporary object URL.
       * @param {Blob} blob - payload to save
       * @param {string} filename - download filename
       * @returns {void}
       */
      const saveBlob = (blob, filename) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      };

      if (results.length === 1) {
        // One file → download the PDF directly.
        saveBlob(new Blob([results[0].bytes], { type: 'application/pdf' }), results[0].name);
      } else {
        // Several files → bundle them into a zip first.
        setStatus(true, t('status.zipping'));
        const zip = new JSZip();
        results.forEach(r => zip.file(r.name, r.bytes));
        const blob = await zip.generateAsync({ type: 'blob' });
        saveBlob(blob, 'converted-pdfs.zip');
      }

      showToast(results.length === 1 ? t('toast.downloaded') : t('toast.zipped', { n: results.length }));
      if (pdfa !== 'none') showToast(t('toast.pdfaNote'));
    } catch (err) {
      console.error(err);
      showToast(t('toast.exportFail'));
    } finally {
      setStatus(false);
    }
  });

  // "Clear" resets everything and scrolls back to the top.
  clearBtn.addEventListener('click', () => {
    files = [];
    renderAll();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // --- Light/dark theme toggle ---
  const themeToggle = document.getElementById('themeToggle');

  /**
   * Keep the theme toggle's aria-label/title in sync with the current theme.
   * @returns {void}
   */
  function syncThemeLabel() {
    const dark = document.documentElement.dataset.theme === 'dark';
    themeToggle.setAttribute('aria-label', dark ? t('theme.toLight') : t('theme.toDark'));
    themeToggle.setAttribute('title', dark ? t('theme.light') : t('theme.dark'));
  }

  themeToggle.addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    // Flip the theme attribute on <html>; CSS variables do the rest.
    document.documentElement.dataset.theme = dark ? 'light' : 'dark';
    // Remember the choice (try/catch because localStorage can fail in private mode).
    try { localStorage.setItem('pdfconvert:theme', dark ? 'light' : 'dark'); } catch (e) {}
    syncThemeLabel();
  });

  syncThemeLabel();

  /* ---------- Language selector ---------- */
  // Custom dropdown: the button face swaps to a short code on small screens
  // via CSS, while the menu always lists full names. Each language is a
  // separate HTML file, so picking one navigates to it.
  const langSelect = document.getElementById('langSelect');
  if (langSelect) {
    const langBtn = langSelect.querySelector('.lang-btn');
    const langMenu = langSelect.querySelector('.lang-menu');
    const langItems = [...langMenu.querySelectorAll('li')];
    const langFull = langBtn.querySelector('.lang-full');
    const langCode = langBtn.querySelector('.lang-code');
    const curFile = location.pathname.split('/').pop() || 'index.html';
    /**
     * Highlight the menu item matching the current HTML file and mirror its
     * full name / short code onto the button face.
     * @returns {void}
     */
    const markLang = () => {
      langItems.forEach(li => {
        const on = li.dataset.value === curFile;
        li.setAttribute('aria-selected', on ? 'true' : 'false');
        if (on) { langFull.textContent = li.dataset.full; langCode.textContent = li.dataset.code; }
      });
    };
    /**
     * Close the language menu and reset the button's aria-expanded state.
     * @returns {void}
     */
    const closeLang = () => { langMenu.hidden = true; langBtn.setAttribute('aria-expanded', 'false'); };
    markLang();
    langBtn.addEventListener('click', e => {
      e.stopPropagation();
      const open = langMenu.hidden;
      langMenu.hidden = !open;
      langBtn.setAttribute('aria-expanded', String(open));
    });
    langItems.forEach(li => li.addEventListener('click', () => { location.href = li.dataset.value; }));
    document.addEventListener('click', e => { if (!langSelect.contains(e.target)) closeLang(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLang(); });
  }

  // Share button: use the native share sheet when available, otherwise copy
  // the page URL to the clipboard and confirm with a toast.
  const shareBtn = document.getElementById('shareBtn');
  if (shareBtn) shareBtn.addEventListener('click', async () => {
    const data = { title: document.title, url: location.href };
    try {
      if (navigator.share) { await navigator.share(data); }
      else {
        await navigator.clipboard.writeText(location.href);
        showToast(t('nav.copied'));
      }
    } catch (e) {}
  });
  // ---------- Footer share + contact dialog ----------
  const footShare = document.getElementById('footShare');
  if (footShare && shareBtn) footShare.addEventListener('click', () => shareBtn.click());

  const contactSheet = document.getElementById('contactSheet');
  const contactBtns = document.querySelectorAll('[data-contact-open]');
  const contactForm = document.getElementById('contactForm');
  const contactStatus = document.getElementById('contactStatus');
  const cfSend = document.getElementById('cfSend');

  /**
   * Hide the contact sheet dialog, if it exists.
   * @returns {void}
   */
  function closeContact(){ if (contactSheet) contactSheet.hidden = true; }
  contactBtns.forEach(btn => btn.addEventListener('click', () => {
    if (!contactSheet) return;
    contactStatus.hidden = true; contactStatus.textContent = '';
    contactStatus.className = 'cStatus';
    contactSheet.hidden = false;
    const n = document.getElementById('cfName'); if (n) n.focus();
  }));
  document.querySelectorAll('[data-close-contact]').forEach(el => el.addEventListener('click', closeContact));
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && contactSheet && !contactSheet.hidden) closeContact(); });

  /**
   * Contact form submit: validate name/email/message client-side, POST to the
   * contact endpoint (with a honeypot field bots fill), show result, close on success.
   * @param {Event} ev - submit event (preventDefault is called)
   * @returns {Promise<void>}
   */
  if (contactForm) contactForm.addEventListener('submit', async ev => {
    ev.preventDefault();
    if (cfSend.disabled) return;
    /**
     * Render a status line inside the sheet.
     * @param {string} msg - translated message
     * @param {boolean} ok - true for success styling, false for error
     * @returns {void}
     */
    const status = (msg, ok) => {
      contactStatus.hidden = false;
      contactStatus.textContent = msg;
      contactStatus.className = 'cStatus ' + (ok ? 'ok' : 'err');
    };
    const name = document.getElementById('cfName').value.trim();
    const email = document.getElementById('cfEmail').value.trim();
    const message = document.getElementById('cfMessage').value.trim();
    if (!name) { status(t('contact.errName'), false); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { status(t('contact.errEmail'), false); return; }
    if (message.length < 10) { status(t('contact.errMessage'), false); return; }
    cfSend.disabled = true;
    const sendLabel = cfSend.querySelector('span');
    const oldLabel = sendLabel ? sendLabel.textContent : '';
    if (sendLabel) sendLabel.textContent = t('contact.sending');
    try {
      const body = new URLSearchParams({
        name, email, message,
        // Honeypot: bots fill the hidden "website" field; humans never see it.
        website: document.querySelector('#contactForm [name="website"]').value || ''
      });
      const res = await fetch('https://jctansg.alwaysdata.net/contact/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        contactForm.reset();
        status(t('contact.success'), true);
        setTimeout(closeContact, 2200);
      } else {
        status(t('contact.error'), false);
      }
    } catch (e) {
      status(t('contact.error'), false);
    } finally {
      cfSend.disabled = false;
      if (sendLabel) sendLabel.textContent = oldLabel;
    }
  });

})();
