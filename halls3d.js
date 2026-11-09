// 3D hall chart. Every column is scaled to its own allowed amount, so one glass plate marks 100% for all halls:
// mint below it is within the rule, coral above it was paid over the rule.
// Labels are real buttons (data-hall) laid over the canvas, so clicks and keyboard work without raycasting.
(function () {
'use strict';

const SP = 1.22, H100 = 1.9;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const phone = () => matchMedia('(max-width: 760px)').matches;
let S = null;  // scene state, built once and reused between reloads

function supported() {
  if (!window.THREE) return false;
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl') || c.getContext('experimental-webgl')); }
  catch (e) { return false; }
}

function build(box, labels) {
  const T = THREE;
  const renderer = new T.WebGLRenderer({antialias: true, alpha: true});
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  box.insertBefore(renderer.domElement, labels);
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(22, 1, .1, 100);
  scene.add(new T.HemisphereLight(0xcfe4ff, 0x0b1424, 1.0));
  const key = new T.DirectionalLight(0xffffff, .9); key.position.set(4, 8, 6); scene.add(key);
  const rim = new T.DirectionalLight(0x8ab4ff, .5); rim.position.set(-6, 3, -4); scene.add(rim);
  const group = new T.Group(); scene.add(group);
  return {box, labels, renderer, scene, cam, group, cols: [], plates: [], width: 0, t0: 0, raf: 0, visible: true, mode: null};
}

const glass = op => new THREE.MeshPhysicalMaterial({color: 0xbfd9f2, transparent: true, opacity: op, roughness: .1, metalness: .1, clearcoat: 1, depthWrite: false});
const solid = (color, op, em) => new THREE.MeshPhysicalMaterial({color, transparent: true, opacity: op, roughness: .2, metalness: .05, clearcoat: 1, clearcoatRoughness: .15, emissive: em, emissiveIntensity: .35});
const edges = (geo, op) => new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({color: 0xffffff, transparent: true, opacity: op}));

function clear() {
  S.group.children.slice().forEach(o => {
    S.group.remove(o);
    o.traverse(x => { if (x.geometry) x.geometry.dispose(); if (x.material) x.material.dispose(); });
  });
}

function setData(halls, selected, fmt) {
  clear();
  const n = halls.length, WIDTH = SP * n + .4;
  S.WIDTH = WIDTH;
  const floor = new THREE.Mesh(new THREE.BoxGeometry(WIDTH, .1, 2.2), glass(.12)); floor.position.y = -.05;
  const fe = edges(floor.geometry, .16); fe.position.y = -.05;
  const plate = new THREE.Mesh(new THREE.BoxGeometry(WIDTH, .02, 2.2), glass(.10)); plate.position.y = H100; plate.renderOrder = 2;
  const pe = edges(plate.geometry, .55); pe.position.y = H100;
  S.group.add(floor, fe, plate, pe);
  S.cols = halls.map((h, i) => {
    const x = (i - (n - 1) / 2) * SP, geo = new THREE.BoxGeometry(.7, 1, .7);
    const dim = selected && selected !== h.id;
    const body = new THREE.Mesh(geo, solid(0x7de3c3, dim ? .2 : .55, 0x1e5a4a)); body.add(edges(geo, dim ? .15 : .4));
    const cap = new THREE.Mesh(geo.clone(), solid(0xff7b5c, dim ? .3 : .9, 0x7a2a14)); cap.add(edges(cap.geometry, dim ? .2 : .6));
    body.position.x = cap.position.x = x;
    S.group.add(body, cap);
    const r = isFinite(h.r) ? h.r : 2;
    return {h, x, okH: Math.min(r, 1) * H100, exH: Math.max(0, r - 1) * H100, body, cap, hot: h.r > 1.15};
  });
  S.fmt = fmt; S.selected = selected; S.mode = null;
  labels();
  S.t0 = performance.now() - (reduced ? 1e5 : 0);
}

function labels() {
  const ph = phone();
  if (S.mode === ph) return;
  S.mode = ph;
  S.labels.innerHTML = S.cols.map(c => {
    const pctText = isFinite(c.h.r) ? Math.round(c.h.r * 100) + '%' : 'без правило';
    const top = (c.hot ? '<small>+' + S.fmt(c.h.excess_cents) + '</small>' : '') + (ph && !c.hot ? '' : pctText);
    return '<button type="button" class="hall-tag' + (c.hot ? ' hot' : '') + (S.selected === c.h.id ? ' sel' : '') + '" data-hall="' + c.h.id + '" aria-label="' + c.h.name + ', ' + pctText + ' от позволеното">' +
      '<span class="ht-top">' + top + '</span><span class="ht-name">' + (ph ? c.h.id : c.h.name) + '</span></button>';
  }).join('') + '<span class="plate-label" aria-hidden="true">100% позволено</span>';
  S.tags = [...S.labels.querySelectorAll('.hall-tag')];
  S.plateLabel = S.labels.querySelector('.plate-label');
}

function fit() {
  const W = S.box.clientWidth, H = S.box.clientHeight;
  if (!W || !H) return;
  S.W = W; S.H = H;
  S.renderer.setSize(W, H);
  const ph = phone();
  S.cam.aspect = W / H; S.cam.fov = ph ? 30 : 22; S.cam.updateProjectionMatrix();
  const hf = 2 * Math.atan(Math.tan(S.cam.fov * Math.PI / 360) * S.cam.aspect), d = (S.WIDTH / 2 + .6) / Math.tan(hf / 2);
  S.cam.position.set(0, d * .32, d); S.cam.lookAt(0, ph ? 1.9 : 1.6, 0);
  labels();
}

const v = () => S.v || (S.v = new THREE.Vector3());
function place(el, x, y, z) {
  const p = v().set(x, y, z).applyMatrix4(S.group.matrixWorld).project(S.cam);
  el.style.left = ((p.x + 1) / 2 * S.W) + 'px'; el.style.top = ((1 - p.y) / 2 * S.H) + 'px';
}

function frame(now) {
  S.raf = 0;
  if (!S.visible || document.hidden) return;
  const t = (now - S.t0) / 1000, ease = k => 1 - Math.pow(1 - Math.min(1, Math.max(0, k)), 3);
  S.cols.forEach((c, i) => {
    const a = Math.max(.001, c.okH * ease((t - .2 - i * .06) / 1.1)), b = Math.max(.001, c.exH * ease((t - 1.2 - i * .04) / .7));
    c.body.scale.y = a; c.body.position.y = a / 2;
    c.cap.scale.y = b; c.cap.position.y = a + b / 2; c.cap.visible = c.exH > .01;
  });
  S.group.rotation.y = reduced ? -.06 : Math.sin(t * .25) * (phone() ? .05 : .1) - .06;
  S.group.updateMatrixWorld();
  S.renderer.render(S.scene, S.cam);
  const fade = Math.min(1, Math.max(0, (t - 1.4) * 1.5));
  S.cols.forEach((c, i) => {
    const tag = S.tags[i];
    place(tag, c.x, c.okH + c.exH + .08, 0);
    const p = v().set(c.x, -.05, 1.1).applyMatrix4(S.group.matrixWorld).project(S.cam);
    tag.style.setProperty('--base', ((1 - p.y) / 2 * S.H - parseFloat(tag.style.top)) + 'px');
    tag.style.setProperty('--fade', fade);
  });
  if (phone()) { place(S.plateLabel, -S.WIDTH / 2 + .1, H100, 1.1); S.plateLabel.style.opacity = fade; }
  else S.plateLabel.style.opacity = 0;
  if (!reduced || t < 3) S.raf = requestAnimationFrame(frame);
}
function kick() { if (!S.raf) S.raf = requestAnimationFrame(frame); }

window.Halls3D = {
  // Returns false when WebGL is unavailable, so the caller can draw flat bars instead.
  render(box, labelsEl, halls, selected, fmt) {
    if (!supported()) return false;
    try {
      if (!S) {
        S = build(box, labelsEl);
        new ResizeObserver(() => { fit(); kick(); }).observe(box);
        new IntersectionObserver(es => { S.visible = es[0].isIntersecting; kick(); }).observe(box);
        document.addEventListener('visibilitychange', kick);
      }
      setData(halls, selected, fmt);
      fit(); kick();
      box.classList.add('is3d');
      return true;
    } catch (e) { return false; }
  },
};
})();
