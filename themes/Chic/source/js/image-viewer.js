// 文章 / 页面图片大图查看器：点击图片打开，滚轮缩放，拖动平移，双击还原
// 点击边缘空白、关闭按钮或按 Esc 退出
(function () {
  'use strict';

  // 查看器样式随脚本注入，避免 style.css 的缓存与脚本不同步时出现无样式错位
  var STYLE_ID = 'image-viewer-style';
  var VIEWER_CSS = [
    '.post-content img{cursor:zoom-in}',
    '.image-viewer{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;background:rgba(8,9,12,.88);opacity:0;visibility:hidden;transition:opacity .18s ease,visibility .18s ease;-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px)}',
    '.image-viewer.open{opacity:1;visibility:visible}',
    '.image-viewer-stage{position:absolute;inset:0;z-index:1;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;overflow:hidden;cursor:zoom-out;touch-action:none}',
    '.image-viewer-img{display:block;width:auto;height:auto;max-width:calc(100vw - 48px);max-height:calc(100vh - 48px);max-height:calc(100dvh - 48px);object-fit:contain;border-radius:2px;background:#111;box-shadow:0 18px 60px rgba(0,0,0,.55);cursor:grab;user-select:none;-webkit-user-select:none;-webkit-user-drag:none;transform-origin:center center;opacity:0;transition:opacity .16s ease,transform .09s ease-out;will-change:transform;touch-action:none}',
    '.image-viewer-img.loaded{opacity:1}',
    '.image-viewer-img.dragging{cursor:grabbing;transition:none}',
    '.image-viewer-loading{position:absolute;z-index:2;color:rgba(255,255,255,.85);font-size:13px;letter-spacing:.5px;pointer-events:none}',
    '.image-viewer-loading.hidden{display:none}',
    '.image-viewer-loading.error{color:#ffb4b4}',
    '.image-viewer-close{position:absolute;top:14px;right:16px;z-index:4;width:42px;height:42px;padding:0 0 3px;display:flex;align-items:center;justify-content:center;border:1px solid rgba(255,255,255,.28);border-radius:50%;background:rgba(20,22,28,.58);color:#fff;font-size:27px;line-height:1;cursor:pointer;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);transition:background .16s ease,transform .16s ease,border-color .16s ease}',
    '.image-viewer-close:hover{background:rgba(255,255,255,.2);border-color:rgba(255,255,255,.55);transform:scale(1.05)}',
    '.image-viewer-close:focus-visible{outline:2px solid #fff;outline-offset:2px}',
    '.image-viewer-scale{position:absolute;right:16px;bottom:14px;z-index:3;min-width:44px;padding:3px 7px;border-radius:6px;background:rgba(20,22,28,.55);color:rgba(255,255,255,.78);font-size:11px;line-height:1.3;text-align:center;pointer-events:none}',
    'html.image-viewer-open,html.image-viewer-open body{overflow:hidden}',
    '@media (max-width:600px){.image-viewer-stage{padding:14px}.image-viewer-img{max-width:calc(100vw - 28px);max-height:calc(100vh - 28px);max-height:calc(100dvh - 28px)}.image-viewer-close{top:10px;right:10px;width:38px;height:38px;font-size:24px}.image-viewer-scale{right:10px;bottom:10px}}'
  ].join('\n');

  function ensureViewerStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.type = 'text/css';
    style.appendChild(document.createTextNode(VIEWER_CSS));
    (document.head || document.documentElement).appendChild(style);
  }

  ensureViewerStyle();

  var MIN_SCALE = 0.25;
  var MAX_SCALE = 8;
  var WHEEL_SENSITIVITY = 0.0015;
  var state = {
    scale: 1,
    tx: 0,
    ty: 0,
    dragging: false,
    moved: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    baseTx: 0,
    baseTy: 0,
    trigger: null
  };

  var overlay = null;
  var stage = null;
  var imgEl = null;
  var closeBtn = null;
  var loadingEl = null;
  var scaleBadge = null;

  function createViewer() {
    overlay = document.createElement('div');
    overlay.className = 'image-viewer';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '图片大图预览');
    overlay.innerHTML =
      '<div class="image-viewer-stage">' +
        '<div class="image-viewer-loading">加载中…</div>' +
        '<img class="image-viewer-img" alt="" draggable="false">' +
      '</div>' +
      '<button type="button" class="image-viewer-close" aria-label="关闭大图" title="关闭（Esc）">×</button>' +
      '<div class="image-viewer-scale" aria-hidden="true">100%</div>';

    document.body.appendChild(overlay);
    stage = overlay.querySelector('.image-viewer-stage');
    imgEl = overlay.querySelector('.image-viewer-img');
    closeBtn = overlay.querySelector('.image-viewer-close');
    loadingEl = overlay.querySelector('.image-viewer-loading');
    scaleBadge = overlay.querySelector('.image-viewer-scale');

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay || e.target === stage) closeViewer();
    });
    closeBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      closeViewer();
    });
    stage.addEventListener('wheel', onWheel, { passive: false });
    imgEl.addEventListener('pointerdown', onPointerDown);
    imgEl.addEventListener('pointermove', onPointerMove);
    imgEl.addEventListener('pointerup', onPointerUp);
    imgEl.addEventListener('pointercancel', onPointerUp);
    imgEl.addEventListener('dragstart', function (e) { e.preventDefault(); });
    imgEl.addEventListener('dblclick', function (e) {
      e.preventDefault();
      resetZoom();
    });
  }

  function ensureViewer() {
    if (!overlay) createViewer();
  }

  function applyTransform() {
    imgEl.style.transform =
      'translate(' + state.tx + 'px, ' + state.ty + 'px) scale(' + state.scale + ')';
    if (scaleBadge) scaleBadge.textContent = Math.round(state.scale * 100) + '%';
  }

  function resetZoom() {
    state.scale = 1;
    state.tx = 0;
    state.ty = 0;
    state.dragging = false;
    state.moved = false;
    state.pointerId = null;
    if (imgEl) {
      imgEl.classList.remove('dragging');
      applyTransform();
    }
  }

  function openViewer(src, alt, trigger) {
    ensureViewer();
    state.trigger = trigger || null;
    resetZoom();
    imgEl.onload = null;
    imgEl.onerror = null;
    imgEl.classList.remove('loaded');
    imgEl.alt = alt || '图片预览';
    loadingEl.textContent = '加载中…';
    loadingEl.classList.remove('hidden', 'error');
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    document.documentElement.classList.add('image-viewer-open');

    imgEl.onload = function () {
      imgEl.classList.add('loaded');
      loadingEl.classList.add('hidden');
    };
    imgEl.onerror = function () {
      imgEl.classList.remove('loaded');
      loadingEl.textContent = '图片加载失败';
      loadingEl.classList.add('error');
    };
    imgEl.src = src;
    if (imgEl.complete && imgEl.naturalWidth > 0) {
      imgEl.classList.add('loaded');
      loadingEl.classList.add('hidden');
    }
    try { closeBtn.focus({ preventScroll: true }); } catch (e) { closeBtn.focus(); }
  }

  function closeViewer() {
    if (!overlay || !overlay.classList.contains('open')) return;
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    document.documentElement.classList.remove('image-viewer-open');
    imgEl.onload = null;
    imgEl.onerror = null;
    imgEl.removeAttribute('src');
    imgEl.classList.remove('loaded', 'dragging');
    state.dragging = false;
    state.moved = false;
    state.pointerId = null;
    if (state.trigger && typeof state.trigger.focus === 'function') {
      try { state.trigger.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
    state.trigger = null;
  }

  function onWheel(e) {
    if (!overlay || !overlay.classList.contains('open')) return;
    e.preventDefault();
    var delta = Math.max(-300, Math.min(300, e.deltaY));
    var factor = Math.exp(-delta * WHEEL_SENSITIVITY);
    var next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, state.scale * factor));
    if (Math.abs(next - state.scale) < 0.0001) return;
    // 以鼠标指针位置为中心缩放
    var rect = overlay.getBoundingClientRect();
    var cx = e.clientX - rect.left - rect.width / 2;
    var cy = e.clientY - rect.top - rect.height / 2;
    var ratio = next / state.scale;
    state.tx = cx - (cx - state.tx) * ratio;
    state.ty = cy - (cy - state.ty) * ratio;
    state.scale = next;
    applyTransform();
  }

  function canPan() {
    return Math.abs(state.scale - 1) > 0.001 || state.tx !== 0 || state.ty !== 0;
  }

  function onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    if (!canPan()) return;
    state.dragging = true;
    state.moved = false;
    state.pointerId = e.pointerId;
    state.startX = e.clientX;
    state.startY = e.clientY;
    state.baseTx = state.tx;
    state.baseTy = state.ty;
    try { imgEl.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    imgEl.classList.add('dragging');
  }

  function onPointerMove(e) {
    if (!state.dragging || e.pointerId !== state.pointerId) return;
    var dx = e.clientX - state.startX;
    var dy = e.clientY - state.startY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) state.moved = true;
    state.tx = state.baseTx + dx;
    state.ty = state.baseTy + dy;
    if (state.moved) applyTransform();
  }

  function onPointerUp(e) {
    if (!state.dragging || e.pointerId !== state.pointerId) return;
    state.dragging = false;
    imgEl.classList.remove('dragging');
    try { imgEl.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  }

  function viewerImageFromEvent(e) {
    var target = e.target;
    var img = target && target.closest ? target.closest('img') : null;
    if (!img) return null;
    if (!img.closest('.post-content')) return null;
    if (img.closest('.image-viewer')) return null;
    if (img.classList.contains('no-image-viewer') || img.hasAttribute('data-no-viewer')) return null;
    return img;
  }

  document.addEventListener('click', function (e) {
    if (e.defaultPrevented) return;
    if (e.button !== undefined && e.button !== 0) return;
    var img = viewerImageFromEvent(e);
    if (!img) return;
    var src = img.currentSrc || img.getAttribute('src') || img.getAttribute('data-src');
    if (!src) return;
    e.preventDefault();
    e.stopPropagation();
    openViewer(src, img.getAttribute('alt') || '', img);
  }, true);

  document.addEventListener('keydown', function (e) {
    if (!overlay || !overlay.classList.contains('open')) return;
    if (e.key === 'Escape' || e.key === 'Esc') {
      e.preventDefault();
      closeViewer();
    }
  });
})();
