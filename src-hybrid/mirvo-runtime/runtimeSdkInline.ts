import type { MirvoBundleManifest } from './protocol';

/**
 * Builds the inline `<script>` + highlight `<style>` injected into `<head>` of any
 * Layer-1 `bundle.html` before mounting inside `<iframe sandbox="allow-scripts" srcDoc={...}>`.
 *
 * Guarantees:
 * - Private `MessageChannel` port handshake (`event.source === window.parent`);
 * - Pure `(stepId, params, derived, labels, mode)` state machine;
 * - Strict `analogySafe` slot protection (`*.term` slots can NEVER be overwritten);
 * - Built-in `[data-m-id]` highlighting (`pulse`, `ring`, `dim-others`);
 * - Built-in Phase 1 input lock (`mode === 'view'` disables bound sliders; `'interact'` unlocks).
 */
export function injectMirvoRuntimeSdk(rawHtml: string, manifest: MirvoBundleManifest): string {
  const safeManifestJson = JSON.stringify(manifest).replace(/<\//g, '<\\/');

  const headPayload = `<style id="mirvo-runtime-styles">
  *, *::before, *::after {
    box-sizing: border-box;
  }
  html, body {
    overscroll-behavior: none;
    -webkit-tap-highlight-color: transparent;
    -webkit-touch-callout: none;
    user-select: none;
    -webkit-user-select: none;
  }
  svg {
    max-width: 100%;
    max-height: 100%;
    overflow: hidden;
    touch-action: none;
  }
  [data-m-id] {
    transition: opacity 220ms ease, filter 220ms ease, transform 220ms ease;
  }
  [data-m-dim="1"] {
    opacity: 0.24 !important;
    filter: grayscale(0.35);
  }
  [data-m-hl="ring"] {
    filter: drop-shadow(0 0 0.5px #E0562B) drop-shadow(0 0 10px rgba(224, 86, 43, 0.52));
  }
  @keyframes mirvoPulseGlow {
    0%, 100% {
      filter: drop-shadow(0 0 2px rgba(27, 77, 255, 0.25));
    }
    50% {
      filter: drop-shadow(0 0 12px rgba(224, 86, 43, 0.72));
    }
  }
  [data-m-hl="pulse"] {
    animation: mirvoPulseGlow 1.15s ease-in-out infinite;
  }
  input[data-m-locked="1"] {
    opacity: 0.52;
    cursor: not-allowed !important;
  }
  [data-m-drag] {
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  [data-m-drag]:hover {
    filter: drop-shadow(0 0 8px rgba(224, 86, 43, 0.38));
  }
  [data-m-drag][data-m-dragging="1"] {
    cursor: grabbing !important;
    filter: drop-shadow(0 0 12px rgba(224, 86, 43, 0.62));
  }
  [data-m-toggle] {
    cursor: pointer;
    touch-action: manipulation;
    user-select: none;
    -webkit-user-select: none;
  }
  [data-m-toggle]:hover {
    filter: drop-shadow(0 0 8px rgba(13, 148, 136, 0.42));
  }
  html[data-m-mode="view"] [data-m-drag],
  html[data-m-mode="view"] [data-m-toggle] {
    cursor: default;
    pointer-events: none;
  }
</style>
<script id="mirvo-runtime-sdk">
(function () {
  'use strict';

  var HOST_MANIFEST = ${safeManifestJson};
  var port = null;
  var bundleDef = null;
  var domReady = false;
  var initialized = false;
  var bootError = null;
  var hlTimer = null;
  var tweenRaf = null;
  var tweenResolve = null;
  var boundSliders = [];
  var lastUserEmitAt = 0;
  var interactiveTargets = [];
  var registeredDragRanges = [];
  var originalSvgViewBox = null;
  var mobileResizeTimer = null;

  try {
    if (typeof SVGGeometryElement !== 'undefined' && SVGGeometryElement.prototype && SVGGeometryElement.prototype.getPointAtLength) {
      var origGetPointAtLength = SVGGeometryElement.prototype.getPointAtLength;
      SVGGeometryElement.prototype.getPointAtLength = function (dist) {
        var total = 0;
        try {
          total = Number(this.getTotalLength());
          if (!Number.isFinite(total) || total < 0) total = 0;
        } catch (e) {
          total = 0;
        }
        var d = Number(dist);
        if (!Number.isFinite(d)) d = 0;
        if (d < 0) d = 0;
        if (total > 0 && d > total) d = total;
        try {
          return origGetPointAtLength.call(this, d);
        } catch (e) {
          return { x: 0, y: 0 };
        }
      };
    }
  } catch (e) {}

  try {
    if (typeof Element !== 'undefined' && Element.prototype && Element.prototype.setAttribute) {
      var origSetAttr = Element.prototype.setAttribute;
      var NON_NEG_SVG_ATTRS = { width: 1, height: 1, r: 1, rx: 1, ry: 1 };
      var NUM_SVG_ATTRS = { x: 1, y: 1, x1: 1, y1: 1, x2: 1, y2: 1, cx: 1, cy: 1, width: 1, height: 1, r: 1, rx: 1, ry: 1 };
      Element.prototype.setAttribute = function (name, value) {
        if (this && this.namespaceURI === 'http://www.w3.org/2000/svg' && NUM_SVG_ATTRS[name]) {
          var str = String(value);
          if (str === 'NaN' || str === 'undefined' || str === 'null' || str === 'Infinity' || str === '-Infinity') {
            return origSetAttr.call(this, name, '0');
          }
          if (NON_NEG_SVG_ATTRS[name]) {
            var n = Number(value);
            if (Number.isFinite(n) && n < 0) {
              return origSetAttr.call(this, name, '0');
            }
          }
        }
        return origSetAttr.call(this, name, value);
      };
    }
  } catch (e) {}

  var state = {
    stepId: '',
    params: {},
    derived: {},
    labels: {},
    mode: 'view'
  };

  function postEvt(evt) {
    if (!port) return;
    try {
      port.postMessage(Object.assign({ v: 1 }, evt));
    } catch (e) {}
  }

  window.onerror = function (msg, _src, line) {
    postEvt({ type: 'error', message: String(msg), line: Number(line || 0) });
  };

  window.addEventListener('unhandledrejection', function (ev) {
    postEvt({
      type: 'error',
      message: String(ev && ev.reason ? ev.reason : 'Unhandled promise rejection')
    });
  });

  var SAFE_BOUNDS = {
    minX: 48,
    maxX: 1152,
    minY: 48,
    maxY: 652,
    mascotSafePx: 0
  };

  function clampNum(val, lo, hi) {
    var n = Number(val);
    if (!Number.isFinite(n)) return lo;
    return Math.min(hi, Math.max(lo, n));
  }

  function computeArrowPoints(x1, y1, x2, y2, size) {
    var s = Number(size) > 0 ? Number(size) : 11;
    var dx = Number(x2) - Number(x1);
    var dy = Number(y2) - Number(y1);
    var len = Math.hypot(dx, dy) || 1;
    var ux = dx / len;
    var uy = dy / len;
    var px = -uy;
    var py = ux;
    var bx = Number(x2) - ux * s;
    var by = Number(y2) - uy * s;
    var hw = s * 0.54;
    return (
      Number(x2).toFixed(1) + ',' + Number(y2).toFixed(1) + ' ' +
      (bx + px * hw).toFixed(1) + ',' + (by + py * hw).toFixed(1) + ' ' +
      (bx - px * hw).toFixed(1) + ',' + (by - py * hw).toFixed(1)
    );
  }

  var SUPERSCRIPT_DIGITS = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻' };
  var SUBSCRIPT_CHARS = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', 'a': 'ₐ', 'e': 'ₑ', 'o': 'ₒ', 'x': 'ₓ', 'i': 'ᵢ', 'r': 'ᵣ', 'u': 'ᵤ', 'v': 'ᵥ' };

  function cleanVisibleMathString(raw) {
    if (typeof raw !== 'string' || (raw.indexOf('^') === -1 && raw.indexOf('_') === -1)) {
      return raw;
    }
    var out = raw.replace(/\^([+-]?\d+)/g, function (_m, exp) {
      var res = '';
      for (var i = 0; i < exp.length; i++) {
        res += SUPERSCRIPT_DIGITS[exp.charAt(i)] || exp.charAt(i);
      }
      return res;
    });
    out = out.replace(/\^([a-zA-Z])/g, '$1');
    out = out.replace(/([A-Za-zΑ-Ωα-ω])_([0-9]+)\b/g, function (_m, base, sub) {
      var res = '';
      for (var j = 0; j < sub.length; j++) {
        res += SUBSCRIPT_CHARS[sub.charAt(j)] || sub.charAt(j);
      }
      return base + res;
    });
    out = out.replace(/([A-Za-zΑ-Ωα-ω])_([A-Za-z]{1,2})\b/g, function (_m, base, sub) {
      var lower = sub.toLowerCase();
      if (sub.length === 1 && SUBSCRIPT_CHARS[lower]) {
        return base + SUBSCRIPT_CHARS[lower];
      }
      return base + '(' + sub + ')';
    });
    out = out.replace(/([A-Za-zΑ-Ωα-ω])_([A-Za-z0-9ʻʼ']+)/g, '$1 ($2)');
    return out.replace(/_/g, ' ').replace(/\^/g, '');
  }

  function sanitizeSvgTypography() {
    var nodes = document.querySelectorAll('svg text, svg tspan');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      for (var c = 0; c < el.childNodes.length; c++) {
        var child = el.childNodes[c];
        if (child && child.nodeType === 3 && child.nodeValue) {
          var cleaned = cleanVisibleMathString(child.nodeValue);
          if (cleaned !== child.nodeValue) {
            child.nodeValue = cleaned;
          }
        }
      }
    }
  }

  function guardBottomRightMascotZone() {
    var svg = document.querySelector('svg');
    if (!svg || !svg.viewBox || !svg.viewBox.baseVal) return;
    var vb = svg.viewBox.baseVal;
    var vbW = vb.width || 960;
    var vbH = vb.height || 560;
    var rect = svg.getBoundingClientRect();
    var scaleX = rect.width > 0 ? vbW / rect.width : 1;
    var scaleY = rect.height > 0 ? vbH / rect.height : 1;
    var safeW = Math.max(150, SAFE_BOUNDS.mascotSafePx * scaleX);
    var safeH = Math.max(150, SAFE_BOUNDS.mascotSafePx * scaleY);
    var zoneX = vb.x + vbW - safeW;
    var zoneY = vb.y + vbH - safeH;

    var texts = svg.querySelectorAll('text');
    for (var i = 0; i < texts.length; i++) {
      var t = texts[i];
      try {
        var ctm = t.getCTM();
        var svgCtm = svg.getCTM();
        var b = t.getBBox();
        if (!b || b.width <= 0) continue;
        var tx = ctm && svgCtm ? b.x + (ctm.e - svgCtm.e) / (svgCtm.a || 1) : b.x;
        var ty = ctm && svgCtm ? b.y + (ctm.f - svgCtm.f) / (svgCtm.d || 1) : b.y;
        if (tx + b.width > zoneX && ty + b.height > zoneY) {
          var dy = (ty + b.height) - (zoneY - 12);
          if (dy > 0 && dy < vbH * 0.45) {
            var curY = Number(t.getAttribute('y'));
            if (Number.isFinite(curY) && (!t.parentElement || t.parentElement === svg)) {
              t.setAttribute('y', String((curY - dy).toFixed(1)));
            }
          }
        }
      } catch (e) {}
    }
  }
  function wrapSafeNumericMap(obj) {
    if (typeof Proxy === 'undefined') return obj;
    return new Proxy(obj, {
      get: function (target, prop, receiver) {
        if (
          typeof prop === 'symbol' ||
          prop === 'toJSON' ||
          prop === 'then' ||
          prop === 'valueOf' ||
          prop === 'toString' ||
          prop === 'constructor' ||
          prop === '__proto__'
        ) {
          return Reflect.get(target, prop, receiver);
        }
        if (Object.prototype.hasOwnProperty.call(target, prop)) {
          var v = target[prop];
          if (typeof v === 'number' && !Number.isFinite(v)) return 0;
          if (v !== undefined) return v;
          return 0;
        }
        if (prop in target) {
          return Reflect.get(target, prop, receiver);
        }
        return 0;
      }
    });
  }

  function cloneState() {
    return {
      stepId: state.stepId,
      params: Object.assign({}, state.params),
      derived: Object.assign({}, state.derived),
      labels: Object.assign({}, state.labels),
      mode: state.mode
    };
  }

  function cloneSafeRenderState() {
    return {
      stepId: state.stepId,
      params: wrapSafeNumericMap(Object.assign({}, state.params)),
      derived: wrapSafeNumericMap(Object.assign({}, state.derived)),
      labels: Object.assign({}, state.labels),
      mode: state.mode
    };
  }

  function getManifest() {
    return (bundleDef && bundleDef.manifest) || HOST_MANIFEST;
  }

  function clampParam(key, rawVal) {
    var m = getManifest();
    var spec = m.params && m.params[key];
    if (!spec) return rawVal;
    var num = Number(rawVal);
    if (!Number.isFinite(num)) num = spec.default;
    if (num < spec.min) num = spec.min;
    if (num > spec.max) num = spec.max;
    if (spec.step && spec.step > 0) {
      num = Math.round(num / spec.step) * spec.step;
    }
    return Number(num.toFixed(4));
  }

  function computeDefaults() {
    var m = getManifest();
    var p = {};
    var paramKeys = Object.keys(m.params || {});
    for (var i = 0; i < paramKeys.length; i++) {
      var k = paramKeys[i];
      p[k] = m.params[k].default;
    }
    var firstStep = (m.steps && m.steps[0]) || null;
    if (firstStep && firstStep.params) {
      var spKeys = Object.keys(firstStep.params);
      for (var j = 0; j < spKeys.length; j++) {
        var sk = spKeys[j];
        if (m.params && m.params[sk]) {
          p[sk] = clampParam(sk, firstStep.params[sk]);
        }
      }
    }
    var lbl = {};
    var slotKeys = Object.keys(m.slots || {});
    for (var s = 0; s < slotKeys.length; s++) {
      var slotName = slotKeys[s];
      lbl[slotName] = String(m.slots[slotName].default || '');
    }
    return {
      stepId: firstStep ? firstStep.id : 's1',
      params: p,
      labels: lbl
    };
  }

  function recomputeDerived() {
    var m = getManifest();
    var out = {};
    if (bundleDef && typeof bundleDef.derive === 'function') {
      try {
        var raw = bundleDef.derive(wrapSafeNumericMap(Object.assign({}, state.params)));
        if (raw && typeof raw === 'object') {
          var rKeys = Object.keys(raw);
          for (var i = 0; i < rKeys.length; i++) {
            var rk = rKeys[i];
            var rv = raw[rk];
            out[rk] = typeof rv === 'number' && !Number.isFinite(rv) ? 0 : rv;
          }
        }
      } catch (e) {}
    }
    var declaredDerived = (m && m.derived) || {};
    var dKeys = Object.keys(declaredDerived);
    for (var j = 0; j < dKeys.length; j++) {
      var dk = dKeys[j];
      if (out[dk] === undefined || (typeof out[dk] === 'number' && !Number.isFinite(out[dk]))) {
        out[dk] = 0;
      }
    }
    state.derived = out;
  }

  function syncSlotsToDom() {
    var slotKeys = Object.keys(state.labels);
    for (var i = 0; i < slotKeys.length; i++) {
      var key = slotKeys[i];
      var nodes = document.querySelectorAll('[data-m-slot="' + key + '"]');
      for (var j = 0; j < nodes.length; j++) {
        nodes[j].textContent = state.labels[key];
      }
    }
  }

  function syncSlidersToDom() {
    var locked = state.mode === 'view';
    for (var i = 0; i < boundSliders.length; i++) {
      var entry = boundSliders[i];
      var el = entry.el;
      var val = state.params[entry.paramKey];
      if (val !== undefined && String(el.value) !== String(val)) {
        el.value = String(val);
      }
      el.disabled = locked;
      if (locked) {
        el.setAttribute('data-m-locked', '1');
      } else {
        el.removeAttribute('data-m-locked');
      }
    }
  }

  function flushRender() {
    if (document.documentElement) {
      document.documentElement.setAttribute('data-m-mode', state.mode);
    }
    recomputeDerived();
    syncSlotsToDom();
    syncSlidersToDom();
    if (bundleDef && typeof bundleDef.render === 'function') {
      try {
        bundleDef.render(cloneSafeRenderState());
      } catch (err) {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[MirvoRuntime] render recovered:', err);
        }
      }
    }
    sanitizeSvgTypography();
  }

  function clientToSvgPoint(targetEl, clientX, clientY) {
    var svg = (targetEl && targetEl.ownerSVGElement) || document.querySelector('svg');
    if (!svg) return { x: clientX, y: clientY };
    try {
      if (typeof svg.createSVGPoint === 'function' && typeof svg.getScreenCTM === 'function') {
        var ctm = svg.getScreenCTM();
        if (ctm) {
          var pt = svg.createSVGPoint();
          pt.x = clientX;
          pt.y = clientY;
          var transformed = pt.matrixTransform(ctm.inverse());
          return { x: transformed.x, y: transformed.y };
        }
      }
    } catch (e) {}
    var rect = svg.getBoundingClientRect();
    var vb = (svg.viewBox && svg.viewBox.baseVal) || { x: 0, y: 0, width: 960, height: 560 };
    var rx = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
    var ry = rect.height > 0 ? (clientY - rect.top) / rect.height : 0;
    return {
      x: (vb.x || 0) + rx * (vb.width || 960),
      y: (vb.y || 0) + ry * (vb.height || 560)
    };
  }

  function setUserParam(paramKey, rawVal, forceEmit) {
    if (state.mode === 'view') return;
    var m = getManifest();
    if (!m || !m.params || !m.params[paramKey]) return;
    cancelActiveTween();
    var nextVal = clampParam(paramKey, rawVal);
    var changed = Math.abs(Number(state.params[paramKey]) - Number(nextVal)) > 1e-6;
    if (changed) {
      state.params[paramKey] = nextVal;
      flushRender();
    }
    var now = performance.now();
    if (forceEmit || (changed && now - lastUserEmitAt > 60)) {
      lastUserEmitAt = now;
      postEvt({
        type: 'paramChanged',
        params: Object.assign({}, state.params),
        derived: Object.assign({}, state.derived),
        by: 'user'
      });
    }
  }

  function bindDrag(targetOrSelector, opts) {
    var el =
      typeof targetOrSelector === 'string'
        ? document.querySelector(targetOrSelector)
        : targetOrSelector;
    if (!el || !opts) return;

    var isFn = typeof opts === 'function';
    var paramKey = !isFn && opts.paramKey ? String(opts.paramKey) : '';
    el.setAttribute('data-m-drag', paramKey || 'custom');

    if (!isFn && Number.isFinite(Number(opts.minCoord)) && Number.isFinite(Number(opts.maxCoord))) {
      registeredDragRanges.push({
        axis: opts.axis === 'y' ? 'y' : 'x',
        minCoord: Math.min(Number(opts.minCoord), Number(opts.maxCoord)),
        maxCoord: Math.max(Number(opts.minCoord), Number(opts.maxCoord))
      });
    }

    var activePointerId = null;
    var startPt = null;
    var startVal = 0;
    var didMove = false;

    function applyDragPoint(pt, isFinal) {
      if (isFn) {
        opts(pt, cloneSafeRenderState(), Boolean(isFinal));
        return;
      }
      if (typeof opts.mapPoint === 'function' && paramKey) {
        var mapped = opts.mapPoint(pt, cloneSafeRenderState());
        setUserParam(paramKey, mapped, Boolean(isFinal));
        return;
      }
      if (!paramKey) return;
      var m = getManifest();
      var spec = m && m.params && m.params[paramKey];
      if (!spec || !startPt) return;

      var axis = opts.axis === 'y' ? 'y' : 'x';
      var minC = Number.isFinite(Number(opts.minCoord)) ? Number(opts.minCoord) : 100;
      var maxC = Number.isFinite(Number(opts.maxCoord)) ? Number(opts.maxCoord) : 500;
      var spanCoord = maxC - minC;
      if (Math.abs(spanCoord) < 1) spanCoord = spanCoord < 0 ? -220 : 220;
      if (opts.invert) spanCoord = -spanCoord;

      var deltaCoord = axis === 'y' ? pt.y - startPt.y : pt.x - startPt.x;
      var paramSpan = Number(spec.max) - Number(spec.min);
      var rawNext = startVal + (deltaCoord / spanCoord) * paramSpan;
      setUserParam(paramKey, rawNext, Boolean(isFinal));
    }

    function beginDrag(ev) {
      if (state.mode === 'view') return;
      if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
      ev.preventDefault();
      ev.stopPropagation();
      cancelActiveTween();
      activePointerId = ev.pointerId;
      didMove = false;
      startPt = clientToSvgPoint(el, ev.clientX, ev.clientY);
      startVal = paramKey && state.params[paramKey] !== undefined ? Number(state.params[paramKey]) : 0;
      el.setAttribute('data-m-dragging', '1');
      if (typeof el.setPointerCapture === 'function') {
        try {
          el.setPointerCapture(ev.pointerId);
        } catch (e) {}
      }
      if (isFn || (opts && typeof opts.mapPoint === 'function')) {
        applyDragPoint(startPt, false);
      }
    }

    el.addEventListener('pointerdown', beginDrag);

    el.addEventListener('pointermove', function (ev) {
      if (activePointerId === null || ev.pointerId !== activePointerId || state.mode === 'view') return;
      ev.preventDefault();
      didMove = true;
      var pt = clientToSvgPoint(el, ev.clientX, ev.clientY);
      applyDragPoint(pt, false);
    });

    function finishPointer(ev) {
      if (activePointerId === null || (ev && ev.pointerId !== activePointerId)) return;
      var pid = activePointerId;
      activePointerId = null;
      el.removeAttribute('data-m-dragging');
      if (typeof el.releasePointerCapture === 'function') {
        try {
          el.releasePointerCapture(pid);
        } catch (e) {}
      }
      if (didMove && ev) {
        var pt = clientToSvgPoint(el, ev.clientX, ev.clientY);
        applyDragPoint(pt, true);
      }
      startPt = null;
      didMove = false;
    }

    el.addEventListener('pointerup', finishPointer);
    el.addEventListener('pointercancel', finishPointer);
    interactiveTargets.push({ kind: 'drag', el: el, onDown: beginDrag });
  }

  function bindToggle(targetOrSelector, paramKeyOrOpts) {
    var el =
      typeof targetOrSelector === 'string'
        ? document.querySelector(targetOrSelector)
        : targetOrSelector;
    if (!el || !paramKeyOrOpts) return;

    var isFn = typeof paramKeyOrOpts === 'function';
    var paramKey =
      typeof paramKeyOrOpts === 'string'
        ? paramKeyOrOpts
        : !isFn && paramKeyOrOpts.paramKey
          ? String(paramKeyOrOpts.paramKey)
          : '';
    el.setAttribute('data-m-toggle', paramKey || 'custom');

    var downPt = null;
    function beginToggle(ev) {
      if (state.mode === 'view') return;
      if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
      ev.stopPropagation();
      downPt = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
      if (typeof el.setPointerCapture === 'function') {
        try {
          el.setPointerCapture(ev.pointerId);
        } catch (e) {}
      }
    }
    el.addEventListener('pointerdown', beginToggle);
    el.addEventListener('pointerup', function (ev) {
      if (!downPt || ev.pointerId !== downPt.id || state.mode === 'view') return;
      var dist = Math.hypot(ev.clientX - downPt.x, ev.clientY - downPt.y);
      downPt = null;
      if (typeof el.releasePointerCapture === 'function') {
        try {
          el.releasePointerCapture(ev.pointerId);
        } catch (e) {}
      }
      if (dist > 16) return;
      ev.stopPropagation();
      if (isFn) {
        paramKeyOrOpts(cloneSafeRenderState());
        return;
      }
      if (!paramKey) return;
      var m = getManifest();
      var spec = m && m.params && m.params[paramKey];
      var lo = spec && Number.isFinite(Number(spec.min)) ? Number(spec.min) : 0;
      var hi = spec && Number.isFinite(Number(spec.max)) ? Number(spec.max) : 1;
      var cur = Number(state.params[paramKey]);
      var mid = (lo + hi) / 2;
      var nextVal = Number.isFinite(cur) && cur > mid ? lo : hi;
      setUserParam(paramKey, nextVal, true);
    });
    el.addEventListener('pointercancel', function () {
      downPt = null;
    });
    interactiveTargets.push({ kind: 'toggle', el: el, onDown: beginToggle });
  }

  // Mobile 26px Finger Touch Hit-Slop: effortlessly grab thin SVG wires/resistors on phones!
  document.addEventListener('pointerdown', function (ev) {
    if (state.mode === 'view' || ev.pointerType !== 'touch') return;
    var t = ev.target;
    if (t && typeof t.closest === 'function' && t.closest('[data-m-drag], [data-m-toggle]')) {
      return;
    }
    var best = null;
    var bestDist = 26;
    for (var i = 0; i < interactiveTargets.length; i++) {
      var item = interactiveTargets[i];
      if (!item || !item.el || !item.el.isConnected) continue;
      try {
        var rect = item.el.getBoundingClientRect();
        if (!rect || (rect.width <= 0 && rect.height <= 0)) continue;
        var dx = ev.clientX < rect.left ? rect.left - ev.clientX : ev.clientX > rect.right ? ev.clientX - rect.right : 0;
        var dy = ev.clientY < rect.top ? rect.top - ev.clientY : ev.clientY > rect.bottom ? ev.clientY - rect.bottom : 0;
        var d = Math.hypot(dx, dy);
        if (d <= bestDist) {
          bestDist = d;
          best = item;
        }
      } catch (e) {}
    }
    if (best && typeof best.onDown === 'function') {
      best.onDown(ev);
    }
  });

  // Portrait Mobile Auto-Fit ViewBox: trims empty outer widescreen margins on phones (~40-65% larger artwork!)
  function applyResponsiveMobileViewBox() {
    var svg = document.querySelector('svg');
    if (!svg || !svg.viewBox || !svg.viewBox.baseVal) return;
    if (!originalSvgViewBox) {
      var base = svg.viewBox.baseVal;
      originalSvgViewBox = {
        x: Number(base.x) || 0,
        y: Number(base.y) || 0,
        w: Number(base.width) || 1200,
        h: Number(base.height) || 700
      };
    }

    var orig = originalSvgViewBox;
    var isPortraitMobile = window.innerWidth < 640 && window.innerHeight > window.innerWidth;
    if (!isPortraitMobile) {
      svg.setAttribute('viewBox', orig.x + ' ' + orig.y + ' ' + orig.w + ' ' + orig.h);
      return;
    }

    var minX = Infinity;
    var minY = Infinity;
    var maxX = -Infinity;
    var maxY = -Infinity;
    var children = svg.children || [];
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      var tag = String(child.tagName || '').toLowerCase();
      if (tag === 'defs' || tag === 'style' || tag === 'script' || tag === 'title' || tag === 'desc') continue;
      try {
        var b = child.getBBox();
        if (!b || (b.width <= 0 && b.height <= 0)) continue;
        // Skip full-canvas background fill rects so we crop around the real illustration
        if (tag === 'rect' && b.width >= orig.w * 0.88 && b.height >= orig.h * 0.88) continue;
        if (b.x < minX) minX = b.x;
        if (b.y < minY) minY = b.y;
        if (b.x + b.width > maxX) maxX = b.x + b.width;
        if (b.y + b.height > maxY) maxY = b.y + b.height;
      } catch (e) {}
    }

    if (!Number.isFinite(minX) || !Number.isFinite(maxX) || maxX - minX < 180) {
      svg.setAttribute('viewBox', orig.x + ' ' + orig.y + ' ' + orig.w + ' ' + orig.h);
      return;
    }

    for (var r = 0; r < registeredDragRanges.length; r++) {
      var dr = registeredDragRanges[r];
      if (dr.axis === 'x') {
        if (dr.minCoord < minX) minX = dr.minCoord;
        if (dr.maxCoord > maxX) maxX = dr.maxCoord;
      } else {
        if (dr.minCoord < minY) minY = dr.minCoord;
        if (dr.maxCoord > maxY) maxY = dr.maxCoord;
      }
    }

    var padX = 44;
    var padTop = 64;
    var padBottom = 44;
    var nx = Math.max(orig.x, minX - padX);
    var ny = Math.max(orig.y, minY - padTop);
    var nx2 = Math.min(orig.x + orig.w, maxX + padX);
    var ny2 = Math.min(orig.y + orig.h, maxY + padBottom);
    var nw = Math.max(460, nx2 - nx);
    var nh = Math.max(360, ny2 - ny);

    if (nw > orig.w * 0.94) {
      svg.setAttribute('viewBox', orig.x + ' ' + orig.y + ' ' + orig.w + ' ' + orig.h);
      return;
    }

    if (nx + nw > orig.x + orig.w) nx = Math.max(orig.x, orig.x + orig.w - nw);
    if (ny + nh > orig.y + orig.h) ny = Math.max(orig.y, orig.y + orig.h - nh);
    svg.setAttribute(
      'viewBox',
      nx.toFixed(1) + ' ' + ny.toFixed(1) + ' ' + nw.toFixed(1) + ' ' + nh.toFixed(1)
    );
  }

  window.addEventListener('resize', function () {
    if (mobileResizeTimer) clearTimeout(mobileResizeTimer);
    mobileResizeTimer = setTimeout(applyResponsiveMobileViewBox, 80);
  });

  function cancelActiveTween() {
    if (tweenRaf !== null) {
      cancelAnimationFrame(tweenRaf);
      tweenRaf = null;
    }
    if (tweenResolve) {
      var r = tweenResolve;
      tweenResolve = null;
      r();
    }
  }

  function tweenParamsTo(targetParams, durationMs) {
    cancelActiveTween();
    var keys = Object.keys(targetParams);
    var startParams = {};
    var hasDelta = false;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      startParams[k] = state.params[k];
      if (Math.abs((startParams[k] || 0) - targetParams[k]) > 1e-4) {
        hasDelta = true;
      }
    }
    if (!hasDelta || durationMs <= 0) {
      for (var j = 0; j < keys.length; j++) {
        state.params[keys[j]] = targetParams[keys[j]];
      }
      flushRender();
      return Promise.resolve();
    }

    return new Promise(function (resolve) {
      tweenResolve = resolve;
      var t0 = performance.now();
      function tick(now) {
        var u = Math.min(1, (now - t0) / durationMs);
        var eased = 1 - Math.pow(1 - u, 3);
        for (var idx = 0; idx < keys.length; idx++) {
          var key = keys[idx];
          var raw = startParams[key] + (targetParams[key] - startParams[key]) * eased;
          state.params[key] = u >= 1 ? targetParams[key] : clampParam(key, raw);
        }
        flushRender();
        if (u < 1) {
          tweenRaf = requestAnimationFrame(tick);
        } else {
          tweenRaf = null;
          tweenResolve = null;
          resolve();
        }
      }
      tweenRaf = requestAnimationFrame(tick);
    });
  }

  function clearHighlightsNow() {
    if (hlTimer !== null) {
      clearTimeout(hlTimer);
      hlTimer = null;
    }
    var all = document.querySelectorAll('[data-m-id]');
    for (var i = 0; i < all.length; i++) {
      all[i].removeAttribute('data-m-hl');
      all[i].removeAttribute('data-m-dim');
    }
  }

  function suggestClosest(input, candidates) {
    var needle = String(input || '').toLowerCase();
    var scored = candidates.map(function (c) {
      var cl = c.toLowerCase();
      var score = cl.indexOf(needle) >= 0 || needle.indexOf(cl) >= 0 ? 0 : 1;
      return { c: c, score: score };
    });
    scored.sort(function (a, b) {
      return a.score - b.score;
    });
    return scored.slice(0, 4).map(function (x) {
      return x.c;
    });
  }

  var cmdQueue = Promise.resolve();

  function enqueueCommand(cmd) {
    cmdQueue = cmdQueue
      .then(function () {
        return handleCommand(cmd);
      })
      .catch(function (err) {
        postEvt({
          type: 'ack',
          cmdId: cmd && cmd.cmdId ? cmd.cmdId : 'unknown',
          ok: false,
          error: 'runtime_error',
          detail: String(err && err.message ? err.message : err),
          state: cloneState()
        });
      });
  }

  function handleCommand(cmd) {
    var m = getManifest();
    var cmdId = String(cmd.cmdId || 'c0');

    if (cmd.type === 'getState') {
      postEvt({ type: 'ack', cmdId: cmdId, ok: true, state: cloneState() });
      return Promise.resolve();
    }

    if (cmd.type === 'setMode') {
      state.mode = cmd.mode === 'interact' ? 'interact' : 'view';
      flushRender();
      postEvt({ type: 'ack', cmdId: cmdId, ok: true, state: cloneState() });
      return Promise.resolve();
    }

    if (cmd.type === 'clearHighlight') {
      clearHighlightsNow();
      postEvt({ type: 'ack', cmdId: cmdId, ok: true, state: cloneState() });
      return Promise.resolve();
    }

    if (cmd.type === 'highlight') {
      var ids = Array.isArray(cmd.ids) ? cmd.ids : [];
      var knownEls = Object.keys(m.elements || {});
      for (var i = 0; i < ids.length; i++) {
        if (!m.elements || !m.elements[ids[i]]) {
          postEvt({
            type: 'ack',
            cmdId: cmdId,
            ok: false,
            error: 'unknown_element',
            detail: 'Unknown data-m-id "' + ids[i] + '"',
            suggestions: suggestClosest(ids[i], knownEls),
            state: cloneState()
          });
          return Promise.resolve();
        }
      }

      clearHighlightsNow();
      var style = cmd.style || 'pulse';
      var allNodes = document.querySelectorAll('[data-m-id]');
      for (var n = 0; n < allNodes.length; n++) {
        var el = allNodes[n];
        var elId = el.getAttribute('data-m-id');
        var isTarget = ids.indexOf(elId) >= 0;
        if (isTarget) {
          el.setAttribute('data-m-hl', style === 'ring' ? 'ring' : 'pulse');
        } else if (style === 'dim-others' && ids.length > 0) {
          el.setAttribute('data-m-dim', '1');
        }
      }

      var ttl = typeof cmd.ttlMs === 'number' ? cmd.ttlMs : 3600;
      if (ttl > 0) {
        hlTimer = setTimeout(clearHighlightsNow, ttl);
      }
      postEvt({ type: 'ack', cmdId: cmdId, ok: true, state: cloneState() });
      return Promise.resolve();
    }

    if (cmd.type === 'resetLabels') {
      var defs = computeDefaults();
      state.labels = defs.labels;
      flushRender();
      postEvt({ type: 'ack', cmdId: cmdId, ok: true, state: cloneState() });
      return Promise.resolve();
    }

    if (cmd.type === 'setLabels') {
      var incoming = cmd.labels && typeof cmd.labels === 'object' ? cmd.labels : {};
      var inKeys = Object.keys(incoming);
      var safeSlotNames = Object.keys(m.slots || {}).filter(function (k) {
        return Boolean(m.slots[k] && m.slots[k].analogySafe);
      });

      for (var li = 0; li < inKeys.length; li++) {
        var slotKey = inKeys[li];
        var slotSpec = m.slots && m.slots[slotKey];
        if (!slotSpec || !slotSpec.analogySafe) {
          postEvt({
            type: 'ack',
            cmdId: cmdId,
            ok: false,
            error: 'forbidden_slot',
            detail: slotSpec
              ? 'Slot "' + slotKey + '" is an immutable scientific term (analogySafe: false).'
              : 'Unknown label slot "' + slotKey + '".',
            suggestions: safeSlotNames,
            state: cloneState()
          });
          return Promise.resolve();
        }
      }

      for (var lj = 0; lj < inKeys.length; lj++) {
        var sk = inKeys[lj];
        var maxLen = (m.slots[sk] && m.slots[sk].maxLen) || 40;
        var cleanTxt = String(incoming[sk] || '').trim().slice(0, maxLen);
        state.labels[sk] = cleanTxt || m.slots[sk].default;
      }

      flushRender();
      postEvt({ type: 'ack', cmdId: cmdId, ok: true, state: cloneState() });
      return Promise.resolve();
    }

    if (cmd.type === 'setParams') {
      var rawP = cmd.params && typeof cmd.params === 'object' ? cmd.params : {};
      var pKeys = Object.keys(rawP);
      var validParamNames = Object.keys(m.params || {});
      var nextTarget = {};

      for (var pi = 0; pi < pKeys.length; pi++) {
        var pk = pKeys[pi];
        if (!m.params || !m.params[pk]) {
          postEvt({
            type: 'ack',
            cmdId: cmdId,
            ok: false,
            error: 'unknown_param',
            detail: 'Unknown parameter "' + pk + '"',
            suggestions: validParamNames,
            state: cloneState()
          });
          return Promise.resolve();
        }
        nextTarget[pk] = clampParam(pk, rawP[pk]);
      }

      var dur = cmd.transition === 'snap' ? 0 : 400;
      return tweenParamsTo(nextTarget, dur).then(function () {
        postEvt({
          type: 'paramChanged',
          params: Object.assign({}, state.params),
          derived: Object.assign({}, state.derived),
          by: 'host'
        });
        postEvt({ type: 'ack', cmdId: cmdId, ok: true, state: cloneState() });
      });
    }

    if (cmd.type === 'goto') {
      var steps = (m && m.steps) || [];
      var targetStep = null;
      for (var si = 0; si < steps.length; si++) {
        if (steps[si].id === cmd.stepId) {
          targetStep = steps[si];
          break;
        }
      }
      if (!targetStep) {
        postEvt({
          type: 'ack',
          cmdId: cmdId,
          ok: false,
          error: 'unknown_step',
          detail: 'Unknown stepId "' + cmd.stepId + '"',
          suggestions: steps.map(function (s) {
            return s.id;
          }),
          state: cloneState()
        });
        return Promise.resolve();
      }

      state.stepId = targetStep.id;
      var mergedParams = Object.assign({}, targetStep.params || {}, cmd.params || {});
      var clampedTarget = {};
      var mpKeys = Object.keys(mergedParams);
      for (var mi = 0; mi < mpKeys.length; mi++) {
        var mk = mpKeys[mi];
        if (m.params && m.params[mk]) {
          clampedTarget[mk] = clampParam(mk, mergedParams[mk]);
        }
      }

      var animDur = cmd.transition === 'snap' ? 0 : 420;
      return tweenParamsTo(clampedTarget, animDur).then(function () {
        if (Array.isArray(targetStep.focus) && targetStep.focus.length > 0) {
          clearHighlightsNow();
          var allEls = document.querySelectorAll('[data-m-id]');
          for (var fi = 0; fi < allEls.length; fi++) {
            var node = allEls[fi];
            if (targetStep.focus.indexOf(node.getAttribute('data-m-id')) >= 0) {
              node.setAttribute('data-m-hl', 'ring');
            }
          }
          hlTimer = setTimeout(clearHighlightsNow, 2600);
        }
        var snap = cloneState();
        postEvt({ type: 'stepEntered', stepId: state.stepId, state: snap });
        postEvt({ type: 'ack', cmdId: cmdId, ok: true, state: snap });
      });
    }

    if (cmd.type === 'reset') {
      cancelActiveTween();
      clearHighlightsNow();
      var initial = computeDefaults();
      state.stepId = initial.stepId;
      state.params = initial.params;
      state.labels = initial.labels;
      flushRender();
      postEvt({ type: 'ack', cmdId: cmdId, ok: true, state: cloneState() });
      return Promise.resolve();
    }

    postEvt({ type: 'ack', cmdId: cmdId, ok: true, state: cloneState() });
    return Promise.resolve();
  }

  function tryBoot() {
    if (initialized || !domReady || !bundleDef) return;
    initialized = true;

    var initial = computeDefaults();
    state.stepId = initial.stepId;
    state.params = initial.params;
    state.labels = initial.labels;

    var ctx = {
      bindSlider: function (paramKey, inputEl) {
        if (!inputEl) return;
        boundSliders.push({ paramKey: paramKey, el: inputEl });
        inputEl.addEventListener('input', function () {
          if (state.mode === 'view') {
            inputEl.value = String(state.params[paramKey]);
            return;
          }
          cancelActiveTween();
          state.params[paramKey] = clampParam(paramKey, inputEl.value);
          flushRender();
          var now = performance.now();
          if (now - lastUserEmitAt > 60) {
            lastUserEmitAt = now;
            postEvt({
              type: 'paramChanged',
              params: Object.assign({}, state.params),
              derived: Object.assign({}, state.derived),
              by: 'user'
            });
          }
        });
      },
      getState: cloneSafeRenderState,
      setUserParam: setUserParam,
      bindDrag: bindDrag,
      bindToggle: bindToggle,
      clientToSvg: clientToSvgPoint,
      clamp: clampNum,
      arrowPoints: computeArrowPoints,
      safeBounds: SAFE_BOUNDS
    };

    var rootEl = document.getElementById('mirvo-root') || document.body;
    if (typeof bundleDef.init === 'function') {
      try {
        bundleDef.init(rootEl, ctx);
      } catch (err) {
        bootError = String(err && err.message ? err.message : err);
        initialized = false;
        postEvt({ type: 'error', message: 'init failed: ' + bootError });
        return;
      }
    }
    flushRender();
    guardBottomRightMascotZone();
    applyResponsiveMobileViewBox();
    setTimeout(applyResponsiveMobileViewBox, 180);

    if (port) {
      postEvt({
        type: 'ready',
        bundleId: getManifest().bundleId,
        state: cloneState()
      });
    }
  }

  window.MirvoRuntime = {
    define: function (definition) {
      bundleDef = definition || {};
      tryBoot();
    },
    setUserParam: setUserParam,
    bindDrag: bindDrag,
    bindToggle: bindToggle,
    clientToSvg: clientToSvgPoint,
    clamp: clampNum,
    arrowPoints: computeArrowPoints,
    safeBounds: SAFE_BOUNDS
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      domReady = true;
      tryBoot();
    });
  } else {
    domReady = true;
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || data.type !== 'MIRVO_PORT_INIT' || !event.ports || !event.ports[0]) return;

    if (port) {
      try {
        port.close();
      } catch (e) {}
    }
    port = event.ports[0];
    port.onmessage = function (msgEv) {
      var cmd = msgEv.data;
      if (!cmd || cmd.v !== 1 || typeof cmd.type !== 'string') return;
      enqueueCommand(cmd);
    };
    if (typeof port.start === 'function') {
      port.start();
    }

    if (bootError) {
      postEvt({
        type: 'error',
        message: 'init failed: ' + bootError
      });
    } else if (initialized) {
      postEvt({
        type: 'ready',
        bundleId: getManifest().bundleId,
        state: cloneState()
      });
    }
  });
})();
</script>`;

  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head[^>]*>/i, (m) => `${m}\n${headPayload}`);
  }
  if (/<html[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${headPayload}</head>`);
  }
  return `<!DOCTYPE html><html lang="uz"><head><meta charset="UTF-8">${headPayload}</head><body>${rawHtml}</body></html>`;
}
