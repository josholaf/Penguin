/*
 * Penguin bridge for Mozilla's PDF.js viewer (injected into viewer.html).
 * Runs inside the viewer iframe: relays page changes/outline to the parent
 * app, snapshots native Mozilla editor annotations (highlight/free-text/ink)
 * for persistence and restores them on load, and extracts page text for
 * read-aloud. Selection itself is left entirely to Mozilla's native editor.
 * Messages are only accepted from the parent window.
 */
(function () {
  'use strict';
  var readySent = false;

  function post(msg) {
    try { window.parent.postMessage(msg, '*'); } catch (e) { /* parent gone */ }
  }
  function app() { return window.PDFViewerApplication || null; }

  function waitReady(cb) {
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      var a = app();
      if (a && a.initialized && a.pdfDocument) {
        clearInterval(timer);
        cb(a);
      } else if (tries > 300) {
        clearInterval(timer);
      }
    }, 150);
  }

  // ---------- native Mozilla editor persistence ----------
  // Highlights/notes are created by Mozilla's own annotation editors (the
  // viewer toolbar Highlight/FreeText tools). Penguin only snapshots the
  // serialized editors to its database and restores them on load, so the
  // viewer's native selection behaviour is never interfered with.
  var pendingRestore = [];
  var lastSnapshotJson = '';

  function uiManager(a) {
    if (!a) return null;
    return (
      a.annotationEditorUIManager ||
      (a._layerProperties && a._layerProperties.annotationEditorUIManager) ||
      (a.pdfViewer && a.pdfViewer._layerProperties && a.pdfViewer._layerProperties.annotationEditorUIManager) ||
      null
    );
  }

  function collectSerializedEditors() {
    var a = app();
    var ui = a && uiManager(a);
    var out = [];
    if (!ui || !a.pdfDocument) return out;
    for (var p = 0; p < a.pdfDocument.numPages; p++) {
      var editors = [];
      try { editors = ui.getEditors(p) || []; } catch (e) { continue; }
      for (var i = 0; i < editors.length; i++) {
        try {
          if (editors[i].deleted) continue;
          var s = editors[i].serialize();
          if (s) {
            // quadPoints can be a Float32Array, which JSON.stringify turns
            // into a plain object and deserialize() cannot read. Normalize.
            if (s.quadPoints && !Array.isArray(s.quadPoints)) {
              s.quadPoints = Array.from(s.quadPoints);
            }
            out.push(s);
          }
        } catch (e) { /* skip busy/empty editors */ }
      }
    }
    return out;
  }

  function snapshotIfChanged(force) {
    try {
      var editors = collectSerializedEditors();
      var json = JSON.stringify(editors);
      if (!force && json === lastSnapshotJson) return;
      lastSnapshotJson = json;
      post({ type: 'penguin:nativeEditors', editors: editors });
    } catch (e) { /* viewer busy */ }
  }

  // view.annotationEditorLayer is an AnnotationEditorLayerBuilder; the real
  // layer (with deserialize/createAndAddNewEditor) is its
  // .annotationEditorLayer property, created on first render.
  function realEditorLayer(view) {
    var builder = view && view.annotationEditorLayer;
    return (builder && builder.annotationEditorLayer) || null;
  }

  async function tryRestorePending() {
    var a = app();
    if (!a || !a.pdfViewer || !pendingRestore.length) return;
    var remaining = [];
    for (var i = 0; i < pendingRestore.length; i++) {
      var data = pendingRestore[i];
      var pageIndex = typeof data.pageIndex === 'number' ? data.pageIndex : -1;
      var view = pageIndex >= 0 ? a.pdfViewer.getPageView(pageIndex) : null;
      var layer = realEditorLayer(view);
      if (!layer) { remaining.push(data); continue; }
      try {
        var editor = await layer.deserialize(data);
        if (editor) layer.add(editor);
      } catch (e) { /* skip unrestorable entry */ }
    }
    pendingRestore = remaining;
  }

  // ---------- parent messages ----------
  async function handleGetText(data) {
    var a = app();
    var texts = {};
    if (a && a.pdfDocument) {
      for (var i = 0; i < (data.pages || []).length; i++) {
        var p = data.pages[i];
        try {
          var page = await a.pdfDocument.getPage(p);
          var tc = await page.getTextContent();
          texts[p] = tc.items.map(function (it) { return it.str || ''; }).join(' ');
          page.cleanup();
        } catch (e) { texts[p] = ''; }
      }
    }
    post({ type: 'penguin:textResult', requestId: data.requestId, texts: texts });
  }

  async function sendOutline(a) {
    try {
      var outline = await a.pdfDocument.getOutline();
      if (!outline) return;
      var flat = [];
      async function walk(items, depth) {
        for (var i = 0; i < items.length; i++) {
          var item = items[i];
          var page = null;
          try {
            var dest = typeof item.dest === 'string' ? await a.pdfDocument.getDestination(item.dest) : item.dest;
            var ref = Array.isArray(dest) ? dest[0] : null;
            if (typeof ref === 'number') page = ref + 1;
            else if (ref) page = (await a.pdfDocument.getPageIndex(ref)) + 1;
          } catch (e) { page = null; }
          flat.push({ title: item.title, page: page, depth: depth });
          if (item.items && item.items.length) await walk(item.items, depth + 1);
        }
      }
      await walk(outline, 0);
      post({ type: 'penguin:outline', items: flat });
    } catch (e) { /* outline is optional */ }
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var d = event.data;
    if (!d || typeof d !== 'object') return;
    var a = app();
    if (d.type === 'penguin:restoreNative') {
      pendingRestore = Array.isArray(d.editors) ? d.editors : [];
      tryRestorePending();
    } else if (d.type === 'penguin:gotoPage') {
      if (a && a.pdfViewer) a.pdfViewer.currentPageNumber = d.page;
    } else if (d.type === 'penguin:setLayout') {
      if (a && a.pdfViewer) {
        a.pdfViewer.spreadMode = d.layout === 'two-page' ? 2 : d.layout === 'single' ? 0 : 0;
        a.pdfViewer.currentPageNumber = a.pdfViewer.currentPageNumber;
      }
    } else if (d.type === 'penguin:getText') {
      handleGetText(d);
    } else if (d.type === 'penguin:clearSelection') {
      try { window.getSelection().removeAllRanges(); } catch (e) { /* noop */ }
    } else if (d.type === 'penguin:setTint') {
      applyTint(d.tint);
    } else if (d.type === 'penguin:addHighlight') {
      addHighlightFromSelection(d.color);
    }
  });

  // ---------- selection relay + link interception ----------
  // Relay text selections to the parent (for web search). The selection
  // itself stays entirely in the viewer; the parent never clears it except
  // on explicit request (penguin:clearSelection).
  var selTimer = null;
  // Cached selection (nodes + boxes) captured while the selection is live.
  // Clicking a Penguin toolbar button blurs this document and can collapse
  // the live selection before the parent's click message arrives, and
  // pdf.js computes highlight boxes from the live selection — so highlight
  // creation must work from this cache.
  var lastSelection = null;
  document.addEventListener('selectionchange', function () {
    if (selTimer) clearTimeout(selTimer);
    selTimer = setTimeout(function () {
      var text = '';
      var rect = null;
      try {
        var s = window.getSelection();
        if (s && !s.isCollapsed && s.rangeCount) {
          text = s.toString().replace(/\s+/g, ' ').trim();
          var r = s.getRangeAt(0).getBoundingClientRect();
          if (r.width > 0) rect = { x: r.x, y: r.y, w: r.width, h: r.height };
          try {
            var anchorEl = s.anchorNode && s.anchorNode.nodeType === 1 ? s.anchorNode : s.anchorNode && s.anchorNode.parentElement;
            var textLayer = anchorEl && anchorEl.closest ? anchorEl.closest('.textLayer') : null;
            var ui0 = uiManager(app());
            var boxes0 = textLayer && ui0 && typeof ui0.getSelectionBoxes === 'function' ? ui0.getSelectionBoxes(textLayer) : null;
            lastSelection = {
              anchorNode: s.anchorNode,
              anchorOffset: s.anchorOffset,
              focusNode: s.focusNode,
              focusOffset: s.focusOffset,
              text: s.toString(),
              textLayer: textLayer,
              boxes: boxes0,
            };
          } catch (e) { /* caching is best-effort */ }
        }
      } catch (e) { /* selection unavailable */ }
      // A collapse caused by clicking Penguin's own UI (the book document
      // lost focus) must not dismiss the selection toolbar/dictionary.
      if (!text) {
        var focused = true;
        try { focused = document.hasFocus(); } catch (e) { /* assume focused */ }
        if (!focused) return;
        lastSelection = null;
      }
      post({ type: 'penguin:selection', text: text, rect: rect });
    }, 200);
  });

  // Penguin chrome fixes for the Mozilla viewer: hide the native Highlight
  // editor button (Penguin highlights are managed its own way) and any
  // native selection popup, so Penguin's own selection toolbar is the one
  // users see.
  var uiFix = document.createElement('style');
  uiFix.id = 'penguin-ui-fix';
  uiFix.textContent = '#editorHighlight{display:none!important}#editorHighlightParamsToolbar{display:none!important}'
    + '#selectionPopup{display:none!important}.editToolbar{display:none!important}';
  (document.head || document.documentElement).appendChild(uiFix);

  // ---------- reading tint ----------
  // Page tints for comfortable reading (sepia / dark / black) applied to the
  // rendered pages; the viewer background follows the tint.
  var TINT_CSS = {
    none: '',
    sepia: '.page{filter:sepia(.38) saturate(.75) brightness(.96) contrast(.98)!important}'
      + '#viewerContainer{background-color:#cfc4a6!important}',
    dark: '.page{filter:invert(1) hue-rotate(180deg) brightness(.92) contrast(1.02)!important}'
      + '#viewerContainer{background-color:#232323!important}',
    black: '.page{filter:invert(1) hue-rotate(180deg) brightness(.8) contrast(1.05)!important}'
      + '#viewerContainer{background-color:#000!important}',
  };
  // Create a native highlight editor from the current selection with the
  // requested colour — mirrors AnnotationEditorUIManager.highlightSelection
  // but passes an explicit colour into the editor constructor.
  function addHighlightFromSelection(color) {
    var a = app();
    var ui = uiManager(a);
    if (!a || !ui || !a.pdfDocument) return;
    var data = null;
    var sel = null;
    try { sel = window.getSelection(); } catch (e) { /* no live selection */ }
    if (sel && !sel.isCollapsed && sel.rangeCount) {
      var anchorElement = sel.anchorNode && sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode && sel.anchorNode.parentElement;
      var liveLayer = anchorElement && anchorElement.closest ? anchorElement.closest('.textLayer') : null;
      var liveBoxes = liveLayer && typeof ui.getSelectionBoxes === 'function' ? ui.getSelectionBoxes(liveLayer) : null;
      if (liveLayer && liveBoxes) {
        data = {
          anchorNode: sel.anchorNode,
          anchorOffset: sel.anchorOffset,
          focusNode: sel.focusNode,
          focusOffset: sel.focusOffset,
          text: sel.toString(),
          textLayer: liveLayer,
          boxes: liveBoxes,
        };
      }
    }
    if (!data && lastSelection) data = lastSelection;
    if (!data || !data.textLayer) return;
    var boxes = data.boxes;
    if (!boxes && typeof ui.getSelectionBoxes === 'function') {
      try { boxes = ui.getSelectionBoxes(data.textLayer); } catch (e) { /* no boxes */ }
    }
    if (!boxes) return;
    var layer = null;
    for (var p = 0; p < a.pdfDocument.numPages; p++) {
      var view = a.pdfViewer.getPageView(p);
      var candidate = realEditorLayer(view);
      if (candidate && typeof candidate.hasTextLayer === 'function' && candidate.hasTextLayer(data.textLayer)) {
        layer = candidate;
        break;
      }
    }
    if (!layer) {
      var current = a.pdfViewer.getPageView(a.pdfViewer.currentPageNumber - 1);
      layer = realEditorLayer(current);
    }
    if (!layer || typeof layer.createAndAddNewEditor !== 'function') return;
    try { if (sel) sel.removeAllRanges(); } catch (e) { /* already collapsed */ }
    lastSelection = null;
    var createData = {
      methodOfCreation: 'penguin_toolbar',
      boxes: boxes,
      anchorNode: data.anchorNode,
      anchorOffset: data.anchorOffset,
      focusNode: data.focusNode,
      focusOffset: data.focusOffset,
      text: data.text,
      color: color,
    };
    var created = false;
    // Exit highlight mode through the toolbar button toggle (the official
    // path). ui.switchToMode(0) is a no-op in the viewer — it only handles
    // HIGHLIGHT — which is why the pen used to stay active. The delayed
    // rechecks cover the mode-change event landing after doCreate ran via
    // the fallback timer (button not yet toggled at first attempt).
    function exitHighlightMode() {
      try { if (typeof ui.unselectAll === 'function') ui.unselectAll(); } catch (e) { /* noop */ }
      try {
        var hlBtn = document.getElementById('editorHighlightButton');
        if (hlBtn && hlBtn.classList.contains('toggled')) hlBtn.click();
      } catch (e) { /* noop */ }
    }
    function doCreate() {
      if (created) return;
      created = true;
      try {
        layer.createAndAddNewEditor({ x: 0, y: 0 }, false, createData);
        if (typeof ui.showAllEditors === 'function') ui.showAllEditors('highlight', true, true);
      } catch (e) { /* editor creation failed */ }
      // Back to plain text selection immediately: no highlight mode, no
      // selected-editor "pen" chrome left behind after tapping a colour.
      exitHighlightMode();
      setTimeout(exitHighlightMode, 700);
      setTimeout(exitHighlightMode, 1600);
      setTimeout(function () { snapshotIfChanged(true); }, 300);
    }
    // createAndAddNewEditor only builds editors while the uiManager mode is
    // HIGHLIGHT (9); switch there first (callback on mode-change event),
    // with a timed fallback in case the event never fires.
    try {
      ui.switchToMode(9, doCreate);
    } catch (e) {
      doCreate();
    }
    setTimeout(function () { if (!created) doCreate(); }, 900);
  }

  function applyTint(tint) {
    var el = document.getElementById('penguin-tint');
    if (!el) {
      el = document.createElement('style');
      el.id = 'penguin-tint';
      (document.head || document.documentElement).appendChild(el);
    }
    el.textContent = TINT_CSS[tint] || '';
  }

  // Annotation links (http/https/mailto/tel) open in Penguin's internal
  // browser instead of a system window. Capture phase + stopPropagation
  // keeps PDF.js's own link handler from also firing.
  function onLinkClick(e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (!/^(https?:|mailto:|tel:)/i.test(href)) return;
    e.preventDefault();
    e.stopPropagation();
    post({ type: 'penguin:openLink', href: href });
  }
  document.addEventListener('click', onLinkClick, true);
  document.addEventListener('auxclick', onLinkClick, true);

  waitReady(function (a) {
    a.eventBus.on('pagechanging', function (e) {
      post({ type: 'penguin:page', page: e.pageNumber });
    });
    a.eventBus.on('pagerendered', function () { tryRestorePending(); });
    a.eventBus.on('pagesloaded', function () {
      tryRestorePending();
      if (!readySent) {
        readySent = true;
        post({ type: 'penguin:ready', numPages: a.pdfDocument.numPages });
      }
    });
    a.eventBus.on('annotationeditormodechanged', function () {
      setTimeout(function () { snapshotIfChanged(false); }, 300);
    });
    setInterval(function () { snapshotIfChanged(false); }, 3000);
    window.addEventListener('pagehide', function () { snapshotIfChanged(true); });
    sendOutline(a);
    if (!readySent) {
      readySent = true;
      post({ type: 'penguin:ready', numPages: a.pdfDocument.numPages });
    }
  });
})();
