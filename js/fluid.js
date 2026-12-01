/* Liquid cursor: a small WebGL2 stable-fluids simulation in SQUAD's gold and aqua.
   Loaded by main.js only for mouse pointers on wide screens without reduced motion.
   The canvas uses mix-blend-mode: screen, so black means "nothing here". */
(() => {
  'use strict';
  const canvas = document.getElementById('fluid');
  if (!canvas) return;
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))) return;

  const SIM = 128, DYE = 512, PRESSURE_ITERS = 14, CURL = 18, FORCE = 4000, IDLE_MS = 4500;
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
    show: `uniform sampler2D dye;
void main(){ o = vec4(1. - exp(-texture(dye, uv).rgb * 1.5), 1.); }`,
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

  let vel, dye, curl, div, pres, aspect = 1;
  function build() {
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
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
    run('curl', curl, { px, vel: vel.read });
    run('vort', vel.write, { px, vel: vel.read, curl, dt, strength: CURL }); vel.swap();
    run('div', div, { px, vel: vel.read });
    for (let i = 0; i < PRESSURE_ITERS; i++) { run('pressure', pres.write, { px, pres: pres.read, div }); pres.swap(); }
    run('grad', vel.write, { px, pres: pres.read, vel: vel.read }); vel.swap();
    run('advect', vel.write, { px, vel: vel.read, src: vel.read, dt, fade: 0.9 }); vel.swap();
    run('advect', dye.write, { px, vel: vel.read, src: dye.read, dt, fade: 1.7 }); dye.swap();
    run('show', null, { px, dye: dye.read });
  }

  let last = 0, lastMove = 0, running = false, prev = null;
  function frame(t) {
    if (document.hidden || t - lastMove > IDLE_MS) { running = false; canvas.classList.remove('is-on'); prev = null; return; }
    step(Math.min((t - last) / 1000, 1 / 30)); last = t;
    requestAnimationFrame(frame);
  }
  function wake() {
    lastMove = performance.now();
    if (running) return;
    running = true; last = lastMove; canvas.classList.add('is-on');
    requestAnimationFrame(frame);
  }

  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const x = e.clientX / innerWidth, y = 1 - e.clientY / innerHeight;
    if (prev) {
      const dx = x - prev[0], dy = y - prev[1];
      if (dx || dy) {
        wake();
        const speed = Math.min(Math.hypot(dx, dy) * 40, 1);
        const mix = Math.sin(performance.now() / 1400) * 0.5 + 0.5;
        const color = COLORS[0].map((c, i) => (c * (1 - mix) + COLORS[1][i] * mix) * (0.04 + speed * 0.16));
        run('splat', vel.write, { px: [0, 0], src: vel.read, point: [x, y], color: [dx * FORCE * aspect, dy * FORCE, 0], radius: 0.0009, aspect }); vel.swap();
        run('splat', dye.write, { px: [0, 0], src: dye.read, point: [x, y], color, radius: 0.0016, aspect }); dye.swap();
      }
    }
    prev = [x, y];
  }, { passive: true });

  let resizeTimer;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(build, 200); });
  build();
})();
