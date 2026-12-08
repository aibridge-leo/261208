/* Shared 3D effects core for Neon Runner and Comet Breaker.
   Renderer + bloom post chain, particle pools, explosions, shockwave rings, WebAudio sfx, banner/popup helpers. */
(function () {
'use strict';
const TAU = Math.PI * 2;
const U = {
  TAU,
  rand: (a, b) => a + Math.random() * (b - a),
  pick: a => a[Math.random() * a.length | 0],
  clamp: (v, a, b) => v < a ? a : v > b ? b : v,
  lerp: (a, b, t) => a + (b - a) * t,
  damp: (k, dt) => 1 - Math.exp(-k * dt),
  reduceMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
};
const { rand, pick } = U;

function createCore(opts) {
  opts = opts || {};
  const $ = id => document.getElementById(id);
  const cv = $('c');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'high-performance' }); }
  catch (e) { return null; }
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(opts.fov || 66, 1, .5, 3000);
  const baseFov = opts.fov || 66;

  /* post */
  const composer = new THREE.EffectComposer(renderer);
  composer.addPass(new THREE.RenderPass(scene, camera));
  const bloom = new THREE.UnrealBloomPass(new THREE.Vector2(256, 256), opts.bloom || .85, .5, opts.threshold || .78);
  composer.addPass(bloom);
  const finalPass = new THREE.ShaderPass({
    uniforms: { tDiffuse: { value: null }, ca: { value: .0016 }, time: { value: 0 }, dmg: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform sampler2D tDiffuse; uniform float ca, time, dmg; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
    void main(){
      vec2 d = vUv-.5; float r2 = dot(d,d);
      vec2 off = d*ca*(1.+r2*5.);
      vec3 c = vec3(texture2D(tDiffuse,vUv+off).r, texture2D(tDiffuse,vUv).g, texture2D(tDiffuse,vUv-off).b);
      c *= 1. - smoothstep(.16,.72,r2)*.6;
      c = mix(c, vec3(1.,.12,.28), dmg*smoothstep(.04,.45,r2));
      c += (h(vUv*vec2(1733.,977.)+fract(time))-.5)*.03;
      gl_FragColor = vec4(c,1.);
    }`
  });
  composer.addPass(finalPass);

  /* particles */
  const PV = `attribute float size; attribute vec4 col; uniform float scale; varying vec4 vC;
  void main(){ vC = col; vec4 mv = modelViewMatrix*vec4(position,1.); gl_PointSize = size*scale/max(.5,-mv.z); gl_Position = projectionMatrix*mv; }`;
  const PFA = `varying vec4 vC; void main(){ float d = length(gl_PointCoord-.5); if(d>.5) discard; float a = smoothstep(.5,0.,d); a*=a;
    vec3 c = mix(vC.rgb, vec3(1.), smoothstep(.22,0.,d)*.75); gl_FragColor = vec4(c, vC.a*a); }`;
  const PFS = `varying vec4 vC; void main(){ float d = length(gl_PointCoord-.5); if(d>.5) discard; float a = smoothstep(.5,.1,d); gl_FragColor = vec4(vC.rgb, vC.a*a*.9); }`;
  class Pool {
    constructor(n, additive) {
      this.n = n; this.i = 0;
      const F = k => new Float32Array(n * k);
      this.pos = F(3); this.col = F(4); this.size = F(1); this.v = F(3);
      this.life = F(1); this.max = F(1); this.s0 = F(1); this.s1 = F(1); this.a0 = F(1); this.drag = F(1); this.grav = F(1);
      const g = new THREE.BufferGeometry();
      const at = (arr, k) => new THREE.BufferAttribute(arr, k).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('position', at(this.pos, 3)); g.setAttribute('col', at(this.col, 4)); g.setAttribute('size', at(this.size, 1));
      this.mat = new THREE.ShaderMaterial({ uniforms: { scale: { value: 400 } }, vertexShader: PV, fragmentShader: additive ? PFA : PFS, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
      this.pts = new THREE.Points(g, this.mat); this.pts.frustumCulled = false; this.pts.renderOrder = additive ? 3 : 2;
      this.g = g; scene.add(this.pts);
    }
    emit(x, y, z, vx, vy, vz, life, s0, s1, r, gg, b, a, drag, grav) {
      const i = this.i; this.i = (i + 1) % this.n;
      this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
      this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
      this.life[i] = this.max[i] = life; this.s0[i] = s0; this.s1[i] = s1;
      this.col[i * 4] = r; this.col[i * 4 + 1] = gg; this.col[i * 4 + 2] = b; this.a0[i] = a;
      this.drag[i] = drag || 1; this.grav[i] = grav || 0;
    }
    update(dt) {
      const { pos, v, life, max, size, col, s0, s1, a0, drag, grav } = this;
      for (let i = 0; i < this.n; i++) {
        if (life[i] <= 0) { if (size[i] !== 0) size[i] = 0; continue; }
        life[i] -= dt;
        if (life[i] <= 0) { size[i] = 0; continue; }
        const k = life[i] / max[i];
        if (drag[i] !== 1) { const f = Math.pow(drag[i], dt * 60); v[i * 3] *= f; v[i * 3 + 1] *= f; v[i * 3 + 2] *= f; }
        v[i * 3 + 1] -= grav[i] * dt;
        pos[i * 3] += v[i * 3] * dt; pos[i * 3 + 1] += v[i * 3 + 1] * dt; pos[i * 3 + 2] += v[i * 3 + 2] * dt;
        size[i] = s1[i] + (s0[i] - s1[i]) * k;
        col[i * 4 + 3] = a0[i] * Math.min(1, k * 1.6);
      }
      this.g.attributes.position.needsUpdate = true; this.g.attributes.size.needsUpdate = true; this.g.attributes.col.needsUpdate = true;
    }
    clear() { this.life.fill(0); this.size.fill(0); }
  }
  const FX = new Pool(opts.fxN || 5000, true), SMOKE = new Pool(opts.smokeN || 1000, false);
  const C = hex => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
  function glowP(x, y, z, vx, vy, vz, life, s0, s1, c, a, drag, grav) { FX.emit(x, y, z, vx, vy, vz, life, s0, s1, c[0], c[1], c[2], a == null ? 1 : a, drag, grav); }

  const ringGeo = new THREE.RingGeometry(.86, 1, 64);
  const rings = [];
  for (let i = 0; i < 16; i++) {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    m.visible = false; m.renderOrder = 4; scene.add(m); rings.push({ m, life: 0 });
  }
  let ringI = 0;
  function ring(x, y, z, r0, r1, life, color, vz, flat) {
    const r = rings[ringI = (ringI + 1) % rings.length];
    Object.assign(r, { x, y, z, r0, r1, life, max: life, vz: vz || 0, flat: flat || null });
    r.m.material.color.set(color); r.m.visible = true;
  }
  const lights = [];
  for (let i = 0; i < 4; i++) { const l = new THREE.PointLight(0xffa060, 0, 140, 2); scene.add(l); lights.push(l); }
  let lightI = 0;
  function lightFlash(x, y, z, power, color) { const l = lights[lightI = (lightI + 1) % lights.length]; l.position.set(x, y, z); l.intensity = power; l.color.set(color || 0xffa060); }
  const debGeo = new THREE.TetrahedronGeometry(1);
  const debMat = new THREE.MeshStandardMaterial({ color: 0x2b2f44, emissive: opts.debrisGlow || 0xff5a1a, emissiveIntensity: .7, flatShading: true, metalness: .4, roughness: .6 });
  const debris = [];
  for (let i = 0; i < 70; i++) { const m = new THREE.Mesh(debGeo, debMat); m.visible = false; scene.add(m); debris.push({ m, life: 0, v: new THREE.Vector3(), s: new THREE.Vector3() }); }
  let debI = 0;

  const fx = { trauma: 0, flashA: 0, dmgA: 0, fovKick: 0, hitStop: 0, slowT: 0 };
  function shake(v) { fx.trauma = Math.min(1, fx.trauma + (U.reduceMotion ? v * .25 : v)); }
  function flash(a) { fx.flashA = Math.max(fx.flashA, a); }

  const GOLD = C(0xffc861);
  function explode(x, y, z, s, colr, vz, drift) {
    vz = vz || 0; colr = colr || C(0xff7a2a); drift = drift || 0;
    const rs = Math.sqrt(s);
    glowP(x, y, z, 0, 0, vz, .22, 26 * s, 40 * s, [1, .95, .85], 1);
    ring(x, y, z, 1, 14 * s, .55 * rs, 0xffffff, vz * .6);
    if (s > 2) ring(x, y, z, 2, 28 * s, .9 * rs, colr[0] > .6 ? 0xff7040 : 0x60c0ff, vz * .4);
    for (let i = 0; i < 26 * s; i++) {
      const th = rand(0, TAU), ph = Math.acos(rand(-1, 1)), sp = rand(25, 90) * rs;
      glowP(x, y, z, Math.sin(ph) * Math.cos(th) * sp, Math.cos(ph) * sp, Math.sin(ph) * Math.sin(th) * sp + vz, rand(.3, .7), rand(1.2, 2.4), .2, Math.random() < .5 ? GOLD : colr, 1, .93);
    }
    for (let i = 0; i < 10 * s; i++) {
      const r = 2.5 * rs;
      glowP(x + rand(-r, r), y + rand(-r, r), z + rand(-r, r), rand(-12, 12), rand(-12, 12), vz + rand(-12, 12), rand(.35, .8), rand(5, 10) * Math.pow(s, .6), rand(12, 18) * Math.pow(s, .6), colr, .8, .95);
    }
    for (let i = 0; i < 5 * s; i++) {
      const r = 2 * rs;
      SMOKE.emit(x + rand(-r, r), y + rand(-r, r), z + rand(-r, r), rand(-5, 5), rand(2, 9), vz * .3 + drift, rand(1, 1.8), rand(4, 7) * Math.pow(s, .6), rand(16, 26) * Math.pow(s, .6), .08, .07, .12, .5, .97);
    }
    for (let i = 0; i < 4 * s && i < 20; i++) {
      const d = debris[debI = (debI + 1) % debris.length];
      d.life = rand(1, 1.8); d.m.visible = true; d.m.position.set(x, y, z);
      const sz = rand(.3, .9) * rs; d.m.scale.set(sz, sz * rand(.5, 1.2), sz);
      d.v.set(rand(-1, 1), rand(-.4, 1.2), rand(-1, 1)).multiplyScalar(rand(18, 50) * rs); d.v.z += vz;
      d.s.set(rand(-9, 9), rand(-9, 9), rand(-9, 9));
    }
    lightFlash(x, y, z, 6 * s, 0xffa060);
    shake(.1 * s);
  }
  function sparks(x, y, z, c, n, sp, vz) {
    for (let i = 0; i < n; i++) glowP(x, y, z, rand(-1, 1) * sp, rand(-1, 1) * sp, rand(-1, 1) * sp + (vz || 0), rand(.12, .3), rand(.8, 1.4), .1, c, 1, .9);
  }

  /* audio */
  let AC = null, master = null, noiseBuf = null, lastBoom = 0, droneGain = null;
  const audio = { muted: false };
  function initAudio() {
    if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
    try {
      AC = new (window.AudioContext || window.webkitAudioContext)();
      master = AC.createGain(); master.gain.value = .45;
      const comp = AC.createDynamicsCompressor(); master.connect(comp); comp.connect(AC.destination);
      noiseBuf = AC.createBuffer(1, AC.sampleRate * 2, AC.sampleRate);
      const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const s = AC.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
      const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = opts.droneHz || 260;
      droneGain = AC.createGain(); droneGain.gain.value = 0;
      s.connect(f); f.connect(droneGain); droneGain.connect(master); s.start();
    } catch (e) { AC = null; }
  }
  function tone(f, dur, type, vol, f2, delay) {
    if (!AC || audio.muted) return;
    const t = AC.currentTime + (delay || 0), o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'square'; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + .05);
  }
  function noise(dur, vol, f, type, f2) {
    if (!AC || audio.muted) return;
    const t = AC.currentTime, s = AC.createBufferSource(); s.buffer = noiseBuf;
    const fl = AC.createBiquadFilter(); fl.type = type || 'lowpass'; fl.frequency.setValueAtTime(f, t); fl.frequency.exponentialRampToValueAtTime(f2 || 50, t + dur);
    const g = AC.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    s.connect(fl); fl.connect(g); g.connect(master); s.start(t, rand(0, 1)); s.stop(t + dur);
  }
  function boom(dur, vol, f) { const now = performance.now(); if (now - lastBoom < 35) return; lastBoom = now; noise(dur, vol, f); }
  function setDrone(v) { if (droneGain) droneGain.gain.value = audio.muted ? 0 : v; }
  const sfx = {
    pop: () => { boom(.45, .38, 2400); tone(170, .22, 'sawtooth', .05, 55); },
    big: () => { boom(1.2, .75, 1600); tone(80, .7, 'sawtooth', .12, 28); },
    hurt: () => { boom(.45, .55, 700); tone(280, .3, 'square', .08, 70); },
    power: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, .12, 'square', .045, 0, i * .06)),
    whoosh: () => noise(.7, .25, 300, 'bandpass', 3000),
    warn: () => [0, .4, .8].forEach(d => tone(440, .28, 'sawtooth', .07, 330, d)),
  };

  /* banner & popups */
  let W = 1, H = 1;
  function showBanner(text, sub, color, dur) {
    const b = $('banner'); if (!b) return;
    b.style.setProperty('--bc', color || '#4fe6ff'); b.style.setProperty('--dur', (dur || 2.4) + 's');
    $('bnT').textContent = text; $('bnS').textContent = sub;
    b.classList.remove('show'); void b.offsetWidth; b.classList.add('show');
  }
  const _v = new THREE.Vector3();
  function toScreen(x, y, z) { _v.set(x, y, z).project(camera); return [(_v.x * .5 + .5) * W, (-_v.y * .5 + .5) * H, _v.z < 1]; }
  const pops = [];
  function popText(x, y, z, text, color, size, vz) {
    if (pops.length > 24) { const o = pops.shift(); o.el.remove(); }
    const el = document.createElement('div'); el.className = 'pop'; el.textContent = text; el.style.color = color; el.style.fontSize = size + 'px';
    $('pops').appendChild(el); pops.push({ el, x, y, z, life: 1, vz: vz || 0 });
  }

  function update(dt, rdt) {
    for (const r of rings) {
      if (r.life <= 0) continue;
      r.life -= dt; if (r.life <= 0) { r.m.visible = false; continue; }
      const k = r.life / r.max, e = 1 - Math.pow(k, 3);
      r.z += r.vz * dt;
      r.m.position.set(r.x, r.y, r.z);
      if (r.flat) r.m.rotation.set(r.flat[0], r.flat[1], r.flat[2]); else r.m.lookAt(camera.position);
      const sc = r.r0 + (r.r1 - r.r0) * e; r.m.scale.set(sc, sc, sc);
      r.m.material.opacity = k * k;
    }
    for (const d of debris) {
      if (d.life <= 0) continue;
      d.life -= dt; if (d.life <= 0) { d.m.visible = false; continue; }
      d.v.y -= 30 * dt; d.v.multiplyScalar(Math.pow(.985, dt * 60));
      d.m.position.addScaledVector(d.v, dt);
      d.m.rotation.x += d.s.x * dt; d.m.rotation.y += d.s.y * dt; d.m.rotation.z += d.s.z * dt;
    }
    for (const l of lights) l.intensity *= Math.pow(.0005, dt);
    FX.update(dt); SMOKE.update(dt);
    for (let i = pops.length - 1; i >= 0; i--) {
      const q = pops[i]; q.life -= rdt; q.y += 6 * rdt; q.z += q.vz * rdt;
      if (q.life <= 0) { q.el.remove(); pops.splice(i, 1); continue; }
      const [sx, sy, ok] = toScreen(q.x, q.y, q.z);
      q.el.style.opacity = ok ? Math.min(1, q.life * 2.5) : 0;
      q.el.style.transform = `translate(${sx}px,${sy}px) translate(-50%,-50%) scale(${1 + (1 - q.life) * .2})`;
    }
    fx.trauma = Math.max(0, fx.trauma - rdt * 1.4);
    fx.flashA = Math.max(0, fx.flashA - rdt * 2.4);
    fx.dmgA = Math.max(0, fx.dmgA - rdt * 1.6);
    fx.fovKick = Math.max(0, fx.fovKick - rdt * 20);
    if (fx.slowT > 0) fx.slowT -= rdt;
  }
  function applyShake() {
    const tr = fx.trauma * fx.trauma * (U.reduceMotion ? .3 : 1);
    if (tr > 0) { camera.position.x += rand(-1, 1) * tr * 2.4; camera.position.y += rand(-1, 1) * tr * 2.4; camera.rotateZ(rand(-1, 1) * tr * .04); }
    const fov = baseFov + fx.fovKick + (fx.slowT > 0 ? -6 : 0);
    if (Math.abs(camera.fov - fov) > .05) { camera.fov += (fov - camera.fov) * .1; camera.updateProjectionMatrix(); }
  }
  function render(now) {
    const fl = $('flash'), dm = $('dmg');
    if (fl) fl.style.opacity = fx.flashA.toFixed(3);
    if (dm) dm.style.opacity = fx.dmgA.toFixed(3);
    finalPass.uniforms.dmg.value = fx.dmgA * .6;
    finalPass.uniforms.ca.value = .0016 + fx.trauma * .006 + fx.dmgA * .004 + fx.fovKick * .0002;
    finalPass.uniforms.time.value = now / 1000;
    composer.render();
  }
  function resize() {
    W = innerWidth; H = innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, 1.6);
    renderer.setPixelRatio(pr); renderer.setSize(W, H, false);
    if (composer.setPixelRatio) composer.setPixelRatio(pr);
    composer.setSize(W, H);
    bloom.setSize(W * pr / 2, H * pr / 2);
    camera.aspect = W / H; camera.updateProjectionMatrix();
    const sc = H * pr / (2 * Math.tan(baseFov * Math.PI / 360));
    FX.mat.uniforms.scale.value = sc; SMOKE.mat.uniforms.scale.value = sc;
  }
  addEventListener('resize', resize);
  resize();
  /* time-scaled loop: cb(dt, rdt, now) */
  function loop(cb, isPaused) {
    let last = performance.now(), ts = 1;
    function frame(now) {
      requestAnimationFrame(frame);
      const rdt = Math.min(.05, Math.max(0, (now - last) / 1000)); last = now;
      if (!isPaused()) {
        if (fx.hitStop > 0) { fx.hitStop -= rdt; cb(0, rdt, now); }
        else {
          const target = fx.slowT > 0 ? .28 : 1;
          ts += (target - ts) * Math.min(1, rdt * (target < 1 ? 12 : 2.5));
          cb(rdt * ts, rdt, now);
        }
      }
      render(now);
    }
    requestAnimationFrame(frame);
  }
  return {
    renderer, scene, camera, composer, bloom, finalPass, FX, SMOKE, C, glowP, ring, lightFlash, explode, sparks,
    fx, shake, flash, initAudio, tone, noise, boom, sfx, audio, setDrone, showBanner, toScreen, popText,
    update, applyShake, loop, size: () => [W, H],
    clearPops() { for (const q of pops) q.el.remove(); pops.length = 0; },
  };
}
function store(key) {
  return {
    get() { try { return +localStorage.getItem(key) || 0; } catch (e) { return 0; } },
    set(v) { try { localStorage.setItem(key, String(v)); } catch (e) {} },
  };
}
window.FXCore = { U, createCore, store };
})();
