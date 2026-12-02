/* Liquid cursor and liquid swipe: a small WebGL2 stable-fluids simulation in SQUAD's gold and aqua.
   Loaded by main.js for mouse pointers on wide screens and for touch screens, never with reduced motion.
   Desktop: the canvas uses mix-blend-mode: screen, so black means "nothing here".
   Touch: the canvas is an ordinary transparent layer (no blend mode, which is what made phones stutter), and the
   simulation runs a lighter tuning: a smaller grid, no swirl passes, fewer pressure steps, quick fades. */
(() => {
  'use strict';
  const canvas = document.getElementById('fluid');
  if (!canvas) return;
  const coarse = matchMedia('(pointer: coarse)').matches; // a touch screen: liquid swipe instead of liquid cursor
  const gl = canvas.getContext('webgl2', { alpha: coarse, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return;

  const SIM = coarse ? 96 : 128, DYE = 512, PRESSURE_ITERS = coarse ? 6 : 14, CURL = 18, FORCE = 4000, IDLE_MS = coarse ? 900 : 4500;
  const COLORS = [[0.89, 0.74, 0.38], [0.37, 0.84, 0.78]]; // foil gold, crest aqua

  const VERT = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }`;
  const HEAD = `#version 300 es
precision highp float; precision highp sampler2D; in vec2 uv; out vec4 o; uniform vec2 px;
#define L(t) texture(t, uv - vec2(px.x, 0.))
#define R(t) texture(t, uv + vec2(px.x, 0.))
#define B(t) texture(t, uv - vec2(0., px.y))
#define T(t) texture(t, uv + vec2(0., px.y))
`;
  const FRAG = {
    splat: `uniform sampler2D src; uniform vec2 point; uniform vec3 color; uniform float radius, aspect;
void main(){ vec2 d = uv - point; d.x *= aspect; o = vec4(texture(src, uv).xyz + exp(-dot(d, d) / radius) * color, 1.); }`,
    advect: `uniform sampler2D vel, src; uniform float dt, fade;
void main(){ o = texture(src, uv - dt * texture(vel, uv).xy * px) / (1. + fade * dt); }`,
    curl: `uniform sampler2D vel;
void main(){ o = vec4(.5 * (R(vel).y - L(vel).y - T(vel).x + B(vel).x), 0., 0., 1.); }`,
    vort: `uniform sampler2D vel, curl; uniform float dt, strength;
void main(){ vec2 f = .5 * vec2(abs(T(curl).x) - abs(B(curl).x), abs(R(curl).x) - abs(L(curl).x));
  f = f / (length(f) + 1e-4) * strength * texture(curl, uv).x; f.y *= -1.;
  o = vec4(texture(vel, uv).xy + f * dt, 0., 1.); }`,
    div: `uniform sampler2D vel;
void main(){ o = vec4(.5 * (R(vel).x - L(vel).x + T(vel).y - B(vel).y), 0., 0., 1.); }`,
    pressure: `uniform sampler2D pres, div;
void main(){ o = vec4((L(pres).x + R(pres).x + B(pres).x + T(pres).x - texture(div, uv).x) * .25, 0., 0., 1.); }`,
    grad: `uniform sampler2D pres, vel;
void main(){ o = vec4(texture(vel, uv).xy - .5 * vec2(R(pres).x - L(pres).x, T(pres).x - B(pres).x), 0., 1.); }`,
    // veil 0: opaque, for screen blending. veil 1: premultiplied alpha, so the bare canvas lays the light over the page.
    show: `uniform sampler2D dye; uniform float veil;
void main(){ vec3 c = 1. - exp(-texture(dye, uv).rgb * 1.5); o = vec4(c, mix(1., max(c.r, max(c.g, c.b)), veil)); }`,
  };

  const compile = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const vs = compile(gl.VERTEX_SHADER, VERT);
  const prog = {};
  for (const [name, body] of Object.entries(FRAG)) {
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, HEAD + body));
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return; // unsupported GPU: leave the page without the effect
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
    prog[name] = { p, u };
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  function target(w, h, internal, format) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.HALF_FLOAT, null);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    return { tex, fbo, w, h };
  }
  const pair = (...a) => { const o = { read: target(...a), write: target(...a), swap() { [o.read, o.write] = [o.write, o.read]; } }; return o; };

  let vel, dye, curl, div, pres, aspect = 1, builtW = 0;
  function build() {
    builtW = innerWidth;
    // a glow is soft by nature, so a phone draws it at one canvas pixel per CSS pixel
    const dpr = coarse ? 1 : Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = Math.round(innerWidth * dpr); canvas.height = Math.round(innerHeight * dpr);
    aspect = canvas.width / canvas.height;
    const sw = Math.round(SIM * aspect), dw = Math.round(DYE * aspect);
    vel = pair(sw, SIM, gl.RG16F, gl.RG); pres = pair(sw, SIM, gl.R16F, gl.RED);
    curl = target(sw, SIM, gl.R16F, gl.RED); div = target(sw, SIM, gl.R16F, gl.RED);
    dye = pair(dw, DYE, gl.RGBA16F, gl.RGBA);
  }

  function run(name, out, uniforms) {
    const { p, u } = prog[name];
    gl.useProgram(p);
    let unit = 0;
    for (const [k, v] of Object.entries(uniforms)) {
      if (v && v.tex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, v.tex); gl.uniform1i(u[k], unit++); }
      else if (typeof v === 'number') gl.uniform1f(u[k], v);
      else if (v.length === 2) gl.uniform2f(u[k], v[0], v[1]);
      else gl.uniform3f(u[k], v[0], v[1], v[2]);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fbo : null);
    gl.viewport(0, 0, out ? out.w : canvas.width, out ? out.h : canvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function step(dt) {
    const px = [1 / vel.read.w, 1 / vel.read.h];
    if (!coarse) { // a thread that lives half a second never gets to swirl, so phones skip the work
      run('curl', curl, { px, vel: vel.read });
      run('vort', vel.write, { px, vel: vel.read, curl, dt, strength: CURL }); vel.swap();
    }
    run('div', div, { px, vel: vel.read });
    for (let i = 0; i < PRESSURE_ITERS; i++) { run('pressure', pres.write, { px, pres: pres.read, div }); pres.swap(); }
    run('grad', vel.write, { px, pres: pres.read, vel: vel.read }); vel.swap();
    run('advect', vel.write, { px, vel: vel.read, src: vel.read, dt, fade: coarse ? 2.5 : 0.9 }); vel.swap();
    // on touch the thread fades fast, and faster still once the finger lifts, so nothing hangs while the page coasts
    run('advect', dye.write, { px, vel: vel.read, src: dye.read, dt, fade: coarse ? (finger ? 5 : 8) : 1.7 }); dye.swap();
    run('show', null, { px, dye: dye.read, veil: coarse ? 1 : 0 });
  }

  let last = 0, lastMove = 0, running = false, dead = false, frames = 0, slow = 0;
  let mouse = null;  // where the mouse trail last ended
  let finger = null; // the one touch allowed to draw: where it was last reported, and the page's scroll position then
  let pen = null;    // where the finger's thread last ended
  function frame(t) {
    const dt = Math.min((t - last) / 1000, 1 / 30);
    // calibration: scrolling always wins. A phone that runs a quarter of sixty frames under 30fps loses the effect for good.
    if (coarse && t - last > 34) slow++;
    if (coarse && ++frames === 60) { dead = slow > 15; frames = slow = 0; }
    if (finger && finger.armed && !dead) trace(Math.max(dt, 1 / 120), t);
    if (dead || document.hidden || t - lastMove > IDLE_MS) { running = false; canvas.classList.remove('is-on'); mouse = pen = null; return; }
    step(dt); last = t;
    requestAnimationFrame(frame);
  }
  function wake() {
    lastMove = performance.now();
    if (running || dead) return;
    running = true; last = lastMove; canvas.classList.add('is-on');
    requestAnimationFrame(frame);
  }

  const splat = (buf, point, color, radius) => { run('splat', buf.write, { px: [0, 0], src: buf.read, point, color, radius, aspect }); buf.swap(); };
  const smooth = (a, b, v) => { const x = Math.min(Math.max((v - a) / (b - a), 0), 1); return x * x * (3 - 2 * x); };

  /* ---------- liquid cursor: the mouse pushes the water and leaves gold-to-aqua dye ---------- */
  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const x = e.clientX / innerWidth, y = 1 - e.clientY / innerHeight;
    if (mouse) {
      const dx = x - mouse[0], dy = y - mouse[1];
      if (dx || dy) {
        wake();
        const speed = Math.min(Math.hypot(dx, dy) * 40, 1), mix = Math.sin(performance.now() / 1400) * 0.5 + 0.5;
        const color = COLORS[0].map((c, i) => (c * (1 - mix) + COLORS[1][i] * mix) * (0.04 + speed * 0.16));
        splat(vel, [x, y], [dx * FORCE * aspect, dy * FORCE, 0], 0.0009);
        splat(dye, [x, y], color, 0.0016);
      }
    }
    mouse = [x, y];
  }, { passive: true });

  /* ---------- liquid swipe: a finger draws a thin thread of foil gold that is gone in under half a second ---------- */
  // Drawn once per frame, never in the touch handlers. Where the finger is now: its last reported place, moved by
  // however far the page has scrolled since (the page follows a dragging finger exactly, and Android reports that
  // finger only a few times a second). The thread is laid down per distance, not per event, so a resting or slow
  // finger leaves next to nothing and a flick leaves an even line; the water is pushed at a fraction of the finger's
  // speed, so the thread drifts on in the direction of the flick after the lift.
  const THREAD = 0.0001, WAKE = 0.0005, GAP = 0.009; // dye and push radii, and dot spacing, in screen heights
  function trace(dt, t) {
    const at = [finger.x / innerWidth, 1 - (finger.y - (scrollY - finger.s)) / innerHeight], from = pen;
    pen = at;
    if (!from) return;
    const dx = at[0] - from[0], dy = at[1] - from[1], len = Math.hypot(dx * aspect, dy);
    if (len < 1e-4) return;
    lastMove = t;
    const steps = Math.min(Math.ceil(len / GAP), 14), part = Math.min(len / steps / GAP, 1); // part: how much of a full-spaced dot each dot is
    const ink = 0.24 * smooth(0.1, 1.2, len / dt) * part, k = 0.035 * SIM * part / dt;
    const color = COLORS[0].map((c) => c * ink), push = [dx * aspect * k, dy * k, 0];
    for (let i = 1; i <= steps; i++) {
      const point = [from[0] + dx * i / steps, from[1] + dy * i / steps];
      splat(vel, point, push, WAKE);
      splat(dye, point, color, THREAD);
    }
  }

  // Touch events, not pointer events: the browser cancels a touch pointer as soon as the page starts to scroll.
  // The thread belongs to the green card stock: a touch that starts on a control, a form or one of the bars draws nothing,
  // and neither does a tap (it starts only after 10px of travel) or a pinch.
  const DRY = 'a, button, input, select, textarea, label, summary, form, .site-head, .thumb-bar';
  addEventListener('touchstart', (e) => {
    const t = e.touches[0]; pen = null;
    finger = e.touches.length === 1 && !e.target.closest(DRY) ? { id: t.identifier, x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY, s: scrollY, armed: false } : null;
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (!finger || e.touches.length !== 1 || t.identifier !== finger.id) { finger = null; return; }
    finger.x = t.clientX; finger.y = t.clientY; finger.s = scrollY;
    if (!finger.armed && Math.hypot(t.clientX - finger.x0, t.clientY - finger.y0) < 10) return;
    finger.armed = true; wake();
  }, { passive: true });
  const lifted = () => { finger = pen = null; };
  addEventListener('touchend', lifted, { passive: true });
  addEventListener('touchcancel', lifted, { passive: true });

  let resizeTimer;
  addEventListener('resize', () => {
    if (coarse && innerWidth === builtW) return; // a phone's address bar sliding away changes only the height: keep the water
    clearTimeout(resizeTimer); resizeTimer = setTimeout(build, 200);
  });
  build();
})();
