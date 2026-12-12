/*
 * Penguin bridge for Mozilla's PDF.js viewer (injected into viewer.html).
 * Runs inside the viewer iframe: relays page changes/selection/outline to
 * the parent app, renders persisted highlight overlays into viewer pages,
 * and extracts page text for read-aloud. Messages are only accepted from
 * the parent window.
 */
(function () {
  'use strict';
  var annotations = [];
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

  // ---------- annotations overlay ----------
  function ensureOverlay(pageEl) {
    var existing = pageEl.querySelector(':scope > .penguin-annotations');
    if (existing) return existing;
    var div = document.createElement('div');
    div.className = 'penguin-annotations';
    div.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:6;';
    pageEl.appendChild(div);
    return div;
  }

  function renderAnnotations() {
    document.querySelectorAll('.penguin-annotations').forEach(function (c) { c.innerHTML = ''; });
    for (var i = 0; i < annotations.length; i++) {
      var ann = annotations[i];
      var pageEl = document.querySelector('.page[data-page-number="' + ann.page + '"]');
      if (!pageEl) continue;
      var layer = ensureOverlay(pageEl);
      ann.rects.forEach(function (rect) {
        var div = document.createElement('div');
        div.style.position = 'absolute';
        div.style.left = (rect.x * 100) + '%';
        div.style.width = Math.max(rect.w * 100, 0.5) + '%';
        if (ann.type === 'highlight') {
          // Tighten to the glyph line: range rects include full line-box leading.
          div.style.top = ((rect.y + rect.h * 0.09) * 100) + '%';
          div.style.height = Math.max(rect.h * 0.82 * 100, 0.4) + '%';
          div.style.background = ann.color + '80';
          div.style.borderRadius = '2px';
          div.style.mixBlendMode = 'multiply';
        } else if (ann.type === 'underline') {
          div.style.top = (rect.y * 100) + '%';
          div.style.height = Math.max(rect.h * 100, 0.4) + '%';
          div.style.borderBottom = '2px solid ' + ann.color;
        } else {
          return;
        }
        layer.appendChild(div);
      });
      if (ann.type === 'note' && ann.rects && ann.rects[0]) {
        var marker = document.createElement('button');
        marker.textContent = 'N';
        marker.title = ann.note || 'Note';
        marker.style.cssText =
          'position:absolute;pointer-events:auto;cursor:pointer;width:20px;height:20px;' +
          'transform:translateY(-50%);border-radius:9999px;background:#fbbf24;color:#451a03;' +
          'font-size:10px;font-weight:700;border:none;box-shadow:0 1px 3px rgba(0,0,0,.35);';
        marker.style.left = (ann.rects[0].x * 100) + '%';
        marker.style.top = (ann.rects[0].y * 100) + '%';
        (function (id) {
          marker.addEventListener('click', function (e) {
            e.stopPropagation();
            post({ type: 'penguin:annotationClick', id: id });
          });
        })(ann.id);
        layer.appendChild(marker);
      }
    }
  }

  // ---------- selection handling ----------
  function isAlnum(ch) {
    return !!ch && /[\p{L}\p{N}'’]/u.test(ch);
  }

  // Shrink a mid-word selection start/end to the nearest word boundary so
  // highlights/copies contain whole words only (unless that would empty it).
  function trimToWordBoundaries(range) {
    var r = range.cloneRange();
    try {
      var endNode = r.endContainer;
      if (endNode.nodeType === 3) {
        var et = endNode.textContent || '';
        var eo = r.endOffset;
        if (eo > 0 && eo < et.length && isAlnum(et[eo - 1]) && isAlnum(et[eo])) {
          var o = eo;
          while (o > 0 && isAlnum(et[o - 1])) o--;
          if (o < eo) r.setEnd(endNode, o);
        }
      }
      var startNode = r.startContainer;
      if (startNode.nodeType === 3) {
        var st = startNode.textContent || '';
        var so = r.startOffset;
        if (so > 0 && so < st.length && isAlnum(st[so - 1]) && isAlnum(st[so])) {
          var o2 = so;
          while (o2 < st.length && isAlnum(st[o2])) o2++;
          if (o2 > so) r.setStart(startNode, o2);
        }
      }
    } catch (e) { /* keep original range */ }
    return r;
  }

  // In two-column layouts PDF.js orders text by baseline across columns, so
  // a drag down one column passes through the other column's lines in DOM
  // order. Drop rects from other columns when start/end are in the same one.
  function filterColumns(rects) {
    if (rects.length < 3) return { kept: rects, dropped: false };
    function colOf(r) { return (r.x + r.w / 2) < 0.5 ? 0 : 1; }
    var firstCol = colOf(rects[0]);
    var lastCol = colOf(rects[rects.length - 1]);
    if (firstCol !== lastCol) return { kept: rects, dropped: false };
    var kept = rects.filter(function (r) { return colOf(r) === firstCol; });
    return { kept: kept.length ? kept : rects, dropped: kept.length !== rects.length };
  }

  function reconstructColumnText(range, kept, pageEl) {
    var col = (kept[0].x + kept[0].w / 2) < 0.5 ? 0 : 1;
    var pageRect = pageEl.getBoundingClientRect();
    var parts = [];
    pageEl.querySelectorAll('.textLayer span').forEach(function (span) {
      try {
        if (!range.intersectsNode(span)) return;
      } catch (e) { return; }
      var sr = span.getBoundingClientRect();
      if (sr.width < 1) return;
      var cx = (sr.left + sr.width / 2 - pageRect.left) / pageRect.width;
      if ((cx < 0.5 ? 0 : 1) !== col) return;
      var t = span.textContent || '';
      if (t.trim()) parts.push(t);
    });
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  }

  function onSelectionMouseUp() {
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    var anchorEl = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode && sel.anchorNode.parentElement;
    if (!anchorEl || !anchorEl.closest('.textLayer')) return;
    var original = sel.getRangeAt(0);
    var range = trimToWordBoundaries(original);
    if (!range.toString().trim()) range = original.cloneRange();
    var startEl = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    var pageEl = startEl && startEl.closest('.page');
    if (!pageEl) return;
    var pageNum = Number(pageEl.getAttribute('data-page-number'));
    var rootRect = pageEl.getBoundingClientRect();
    var rawRects = [];
    Array.prototype.forEach.call(range.getClientRects(), function (r) {
      if (r.width < 1 || r.height < 1) return;
      var fx = Math.max(0, (r.left - rootRect.left) / rootRect.width);
      var fy = Math.max(0, (r.top - rootRect.top) / rootRect.height);
      rawRects.push({
        x: fx,
        y: fy,
        w: Math.max(0, Math.min(1 - fx, r.width / rootRect.width)),
        h: Math.max(0, Math.min(1 - fy, r.height / rootRect.height)),
      });
    });
    if (!rawRects.length) return;
    var filtered = filterColumns(rawRects);
    var text = range.toString().trim();
    if (filtered.dropped) {
      var rebuilt = reconstructColumnText(range, filtered.kept, pageEl);
      if (rebuilt) text = rebuilt;
    }
    if (!text) return;
    try {
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (e) { /* visual selection stays as-is */ }
    var last = filtered.kept[filtered.kept.length - 1];
    post({
      type: 'penguin:selection',
      text: text,
      rects: filtered.kept,
      page: pageNum,
      x: last.x * rootRect.width + rootRect.left,
      y: (last.y + last.h) * rootRect.height + rootRect.top,
    });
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
    if (d.type === 'penguin:annotations') {
      annotations = Array.isArray(d.annotations) ? d.annotations : [];
      renderAnnotations();
    } else if (d.type === 'penguin:gotoPage') {
      if (a && a.pdfViewer) a.pdfViewer.currentPageNumber = d.page;
    } else if (d.type === 'penguin:setLayout') {
      if (a && a.pdfViewer) {
        a.pdfViewer.spreadMode = d.layout === 'two-page' ? 2 : d.layout === 'single' ? 0 : 0;
        a.pdfViewer.currentPageNumber = a.pdfViewer.currentPageNumber;
      }
    } else if (d.type === 'penguin:getText') {
      handleGetText(d);
    }
  });

  waitReady(function (a) {
    a.eventBus.on('pagechanging', function (e) {
      post({ type: 'penguin:page', page: e.pageNumber });
    });
    a.eventBus.on('pagerendered', function () { renderAnnotations(); });
    a.eventBus.on('pagesloaded', function () {
      renderAnnotations();
      if (!readySent) {
        readySent = true;
        post({ type: 'penguin:ready', numPages: a.pdfDocument.numPages });
      }
    });
    document.addEventListener('mouseup', onSelectionMouseUp, true);
    sendOutline(a);
    renderAnnotations();
    if (!readySent) {
      readySent = true;
      post({ type: 'penguin:ready', numPages: a.pdfDocument.numPages });
    }
  });
})();
