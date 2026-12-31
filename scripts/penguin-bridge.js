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

  async function tryRestorePending() {
    var a = app();
    if (!a || !a.pdfViewer || !pendingRestore.length) return;
    var remaining = [];
    for (var i = 0; i < pendingRestore.length; i++) {
      var data = pendingRestore[i];
      var pageIndex = typeof data.pageIndex === 'number' ? data.pageIndex : -1;
      var view = pageIndex >= 0 ? a.pdfViewer.getPageView(pageIndex) : null;
      var layer = view && view.annotationEditorLayer;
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
    }
  });

  // ---------- selection relay + link interception ----------
  // Relay text selections to the parent (for web search). The selection
  // itself stays entirely in the viewer; the parent never clears it except
  // on explicit request (penguin:clearSelection).
  var selTimer = null;
  document.addEventListener('selectionchange', function () {
    if (selTimer) clearTimeout(selTimer);
    selTimer = setTimeout(function () {
      var text = '';
      try {
        var s = window.getSelection();
        if (s && !s.isCollapsed && s.rangeCount) {
          text = s.toString().replace(/\s+/g, ' ').trim();
        }
      } catch (e) { /* selection unavailable */ }
      post({ type: 'penguin:selection', text: text });
    }, 200);
  });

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
