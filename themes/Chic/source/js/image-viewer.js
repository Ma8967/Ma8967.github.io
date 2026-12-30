// 文章 / 页面图片大图查看器：点击图片打开，滚轮缩放，拖动平移，双击还原
// 点击边缘空白、关闭按钮或按 Esc 退出
(function () {
  'use strict';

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
