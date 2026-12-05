/*
  View3D: a tiny WebGL viewer for DripDraft, without external libraries.
  A garment is built as an "inflated silhouette": its 2D outline is rasterised,
  a signed distance field gives the thickness at every point, and two surfaces
  (front and back) are stitched along the outline. The 2D views of the editor
  are used as textures, so every 2D feature shows up on the 3D model, and a hit
  on the model maps straight back to 2D coordinates (u * 1000, (1 - v) * 1000).
*/
window.View3D = function (canvas, opts) {
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
  if (!gl) return null;

  /* ---------- shaders ---------- */
  const VS = `attribute vec3 p;attribute vec3 n;attribute vec2 t;uniform mat4 mvp;uniform mat3 nm;varying vec3 vn;varying vec2 vt;
    void main(){vn=nm*n;vt=t;gl_Position=mvp*vec4(p,1.);}`;
  const FS = `precision mediump float;varying vec3 vn;varying vec2 vt;uniform sampler2D tex;
    void main(){vec3 c=texture2D(tex,vt).rgb;vec3 N=normalize(vn);if(!gl_FrontFacing)N=-N;
    vec3 L1=normalize(vec3(-.45,.65,.8));vec3 L2=normalize(vec3(.75,.15,.45));
    float d=.52+.42*max(dot(N,L1),0.)+.16*max(dot(N,L2),0.);
    float rim=pow(1.-clamp(N.z,0.,1.),3.)*.1;
    gl_FragColor=vec4(c*d+rim,1.);}`;
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  const A = { p: gl.getAttribLocation(prog, 'p'), n: gl.getAttribLocation(prog, 'n'), t: gl.getAttribLocation(prog, 't') };
  const U = { mvp: gl.getUniformLocation(prog, 'mvp'), nm: gl.getUniformLocation(prog, 'nm'), tex: gl.getUniformLocation(prog, 'tex') };

  /* ---------- math ---------- */
  const persp = (f, a, n, fa) => { const t = 1 / Math.tan(f / 2), r = 1 / (n - fa); return new Float32Array([t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (n + fa) * r, -1, 0, 0, 2 * n * fa * r, 0]); };
  const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
  const rot3 = (yaw, pitch) => { // R = Rx(pitch) * Ry(yaw), row-major 3x3
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    return [cy, 0, sy, sp * sy, cp, -sp * cy, -cp * sy, sp, cp * cy];
  };

  /* ---------- distance field ---------- */
  function edt(bin, R, target) {
    const INF = 1e20, f = new Float64Array(R * R), tmp = new Float64Array(R), d = new Float64Array(R), v = new Int32Array(R), z = new Float64Array(R + 1);
    for (let i = 0; i < R * R; i++) f[i] = bin[i] === target ? INF : 0;
    const pass = (off, stride) => {
      for (let q = 0; q < R; q++) tmp[q] = f[off + q * stride];
      let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < R; q++) {
        let s = ((tmp[q] + q * q) - (tmp[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
        while (s <= z[k]) { k--; s = ((tmp[q] + q * q) - (tmp[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
        k++; v[k] = q; z[k] = s; z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < R; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + tmp[v[k]]; }
      for (let q = 0; q < R; q++) f[off + q * stride] = d[q];
    };
    for (let x = 0; x < R; x++) pass(x, R);
    for (let y = 0; y < R; y++) pass(y * R, 1);
    for (let i = 0; i < R * R; i++) f[i] = Math.sqrt(f[i]);
    return f;
  }

  /* ---------- mesh from silhouette ---------- */
  const meshes = {};
  function build(mask, prof) {
    const R = 256, k = R / 1000, c = document.createElement('canvas'); c.width = c.height = R;
    const g = c.getContext('2d', { willReadFrequently: true }); g.scale(k, k); g.fillStyle = '#000'; g.fill(mask);
    const px = g.getImageData(0, 0, R, R).data, inside = new Uint8Array(R * R);
    for (let i = 0; i < R * R; i++) inside[i] = px[i * 4 + 3] > 127 ? 1 : 0;
    const din = edt(inside, R, 1), dout = edt(inside, R, 0), sdf = new Float32Array(R * R);
    for (let i = 0; i < R * R; i++) sdf[i] = (inside[i] ? din[i] - .5 : -(dout[i] - .5)) / k;
    const sample = (x, y) => {
      let fx = x * k - .5, fy = y * k - .5; fx = Math.max(0, Math.min(R - 1.001, fx)); fy = Math.max(0, Math.min(R - 1.001, fy));
      const x0 = fx | 0, y0 = fy | 0, ax = fx - x0, ay = fy - y0, i = y0 * R + x0;
      return (sdf[i] * (1 - ax) + sdf[i + 1] * ax) * (1 - ay) + (sdf[i + R] * (1 - ax) + sdf[i + R + 1] * ax) * ay;
    };
    const G = 128, st = 1000 / G, W = G + 1, sd = new Float32Array(W * W);
    for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) sd[j * W + i] = sample(i * st, j * st);
    const used = new Uint8Array(W * W), cells = [];
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const a = j * W + i, b = a + 1, c2 = a + W, d = c2 + 1;
      if (sd[a] > 0 || sd[b] > 0 || sd[c2] > 0 || sd[d] > 0) { cells.push(a); used[a] = used[b] = used[c2] = used[d] = 1; }
    }
    const remap = new Int32Array(W * W).fill(-1), xs = [], ys = [], hs = [];
    const height = dd => { const t1 = Math.min(dd / prof.D1, 1), t2 = Math.min(dd / prof.D2, 1); return prof.H1 * Math.sqrt(1 - (1 - t1) ** 2) + prof.H2 * t2 * t2 * (3 - 2 * t2); };
    for (let idx = 0; idx < W * W; idx++) {
      if (!used[idx]) continue;
      let x = (idx % W) * st, y = ((idx / W) | 0) * st, s = sd[idx];
      for (let it = 0; it < 3 && s < 0; it++) { // pull outside points onto the outline
        const gx = sample(x + 2, y) - sample(x - 2, y), gy = sample(x, y + 2) - sample(x, y - 2), l = Math.hypot(gx, gy) || 1;
        x -= gx / l * s; y -= gy / l * s; s = sample(x, y);
      }
      remap[idx] = xs.length; xs.push(x); ys.push(y); hs.push(height(Math.max(0, s)));
    }
    const nv = xs.length, side = back => {
      const pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), nor = new Float32Array(nv * 3), ind = new Uint16Array(cells.length * 6);
      for (let i = 0; i < nv; i++) {
        pos[i * 3] = (xs[i] - 500) / 500; pos[i * 3 + 1] = (500 - ys[i]) / 500; pos[i * 3 + 2] = (back ? -hs[i] : hs[i]) / 500;
        uv[i * 2] = back ? (1000 - xs[i]) / 1000 : xs[i] / 1000; uv[i * 2 + 1] = 1 - ys[i] / 1000;
      }
      let o = 0;
      for (const a of cells) {
        const A1 = remap[a], B1 = remap[a + 1], C1 = remap[a + W], D1 = remap[a + W + 1];
        if (back) { ind[o++] = A1; ind[o++] = B1; ind[o++] = C1; ind[o++] = B1; ind[o++] = D1; ind[o++] = C1; }
        else { ind[o++] = A1; ind[o++] = C1; ind[o++] = B1; ind[o++] = B1; ind[o++] = C1; ind[o++] = D1; }
      }
      for (let t = 0; t < ind.length; t += 3) {
        const a = ind[t] * 3, b = ind[t + 1] * 3, c3 = ind[t + 2] * 3;
        const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c3] - pos[a], vy = pos[c3 + 1] - pos[a + 1], vz = pos[c3 + 2] - pos[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        for (const q of [a, b, c3]) { nor[q] += nx; nor[q + 1] += ny; nor[q + 2] += nz; }
      }
      for (let i = 0; i < nv; i++) { const l = Math.hypot(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]) || 1; nor[i * 3] /= l; nor[i * 3 + 1] /= l; nor[i * 3 + 2] /= l; }
      const buf = (data, target = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
      return { pos, uv, ind, bp: buf(pos), bn: buf(nor), bt: buf(uv), bi: buf(ind, gl.ELEMENT_ARRAY_BUFFER), count: ind.length };
    };
    return [side(false), side(true)];
  }

  /* ---------- textures ---------- */
  const tex = [0, 1].map(() => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255])); return t; });
  function setTexture(i, src) {
    gl.bindTexture(gl.TEXTURE_2D, tex[i]); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  /* ---------- camera ---------- */
  const cam = { yaw: .45, pitch: .12, dist: 3.1, fov: 35 * Math.PI / 180 };
  let cur = null, anim = 0;
  function render() {
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!cur) return;
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.useProgram(prog);
    const r = rot3(cam.yaw, cam.pitch);
    const M = new Float32Array([r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0, 0, 0, 0, 1]);
    const V = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -cam.dist, 1]);
    const mvp = mul(persp(cam.fov, canvas.width / canvas.height, .1, 20), mul(V, M));
    gl.uniformMatrix4fv(U.mvp, false, mvp);
    gl.uniformMatrix3fv(U.nm, false, new Float32Array([r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]]));
    gl.uniform1i(U.tex, 0); gl.activeTexture(gl.TEXTURE0);
    cur.forEach((m, i) => {
      gl.bindTexture(gl.TEXTURE_2D, tex[i]);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.bp); gl.enableVertexAttribArray(A.p); gl.vertexAttribPointer(A.p, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.bn); gl.enableVertexAttribArray(A.n); gl.vertexAttribPointer(A.n, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.bt); gl.enableVertexAttribArray(A.t); gl.vertexAttribPointer(A.t, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.bi); gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
    });
  }

  /* ---------- picking ---------- */
  function raycast(cx, cy) {
    if (!cur) return null;
    const rc = canvas.getBoundingClientRect(), nx = (cx - rc.left) / rc.width * 2 - 1, ny = 1 - (cy - rc.top) / rc.height * 2, t = Math.tan(cam.fov / 2), asp = rc.width / rc.height;
    const r = rot3(cam.yaw, cam.pitch), inv = v => [r[0] * v[0] + r[3] * v[1] + r[6] * v[2], r[1] * v[0] + r[4] * v[1] + r[7] * v[2], r[2] * v[0] + r[5] * v[1] + r[8] * v[2]];
    const o = inv([0, 0, cam.dist]), d = inv([nx * t * asp, ny * t, -1]);
    let best = null, bt = 1e9;
    cur.forEach((m, sideI) => {
      const P = m.pos, I = m.ind;
      for (let q = 0; q < I.length; q += 3) {
        const a = I[q] * 3, b = I[q + 1] * 3, c = I[q + 2] * 3;
        const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2], e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
        const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x, det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-9) continue;
        const id = 1 / det, tx = o[0] - P[a], ty = o[1] - P[a + 1], tz = o[2] - P[a + 2], u = (tx * px + ty * py + tz * pz) * id;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x, v = (d[0] * qx + d[1] * qy + d[2] * qz) * id;
        if (v < 0 || u + v > 1) continue;
        const tt = (e2x * qx + e2y * qy + e2z * qz) * id;
        if (tt > 0 && tt < bt) {
          bt = tt; const ia = I[q] * 2, ib = I[q + 1] * 2, ic = I[q + 2] * 2, w = 1 - u - v, T = m.uv;
          best = { side: sideI, x: (T[ia] * w + T[ib] * u + T[ic] * v) * 1000, y: (1 - (T[ia + 1] * w + T[ib + 1] * u + T[ic + 1] * v)) * 1000 };
        }
      }
    });
    return best;
  }

  /* ---------- interaction ---------- */
  const ptrs = new Map(); let mode = null, last = null, pinch0 = 0, dist0 = 0;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2) { if (mode === 'app') opts.up(); mode = 'pinch'; const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); dist0 = cam.dist; return; }
    last = { x: e.clientX, y: e.clientY };
    mode = e.button === 2 ? 'orbit' : (opts.down(raycast(e.clientX, e.clientY), e) ? 'app' : 'orbit');
  });
  canvas.addEventListener('pointermove', e => {
    if (!ptrs.has(e.pointerId)) return; ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (mode === 'pinch' && ptrs.size === 2) { const [a, b] = [...ptrs.values()]; cam.dist = Math.min(6, Math.max(1.4, dist0 * pinch0 / Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)))); opts.changed(); return; }
    if (mode === 'orbit') { cam.yaw += (e.clientX - last.x) * .01; cam.pitch = Math.max(-1.2, Math.min(1.2, cam.pitch + (e.clientY - last.y) * .01)); last = { x: e.clientX, y: e.clientY }; opts.changed(); }
    else if (mode === 'app') opts.move(raycast(e.clientX, e.clientY));
  });
  const end = e => { ptrs.delete(e.pointerId); if (mode === 'app') opts.up(); if (!ptrs.size) mode = null; else if (mode === 'pinch') mode = null; };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('wheel', e => { e.preventDefault(); cam.dist = Math.min(6, Math.max(1.4, cam.dist * (e.deltaY > 0 ? 1.08 : 1 / 1.08))); opts.changed(); }, { passive: false });

  return {
    setModel(key, mask, prof) { if (!meshes[key]) meshes[key] = build(mask, prof); cur = meshes[key]; },
    setTexture, render, raycast,
    resize(w, h) { canvas.width = w; canvas.height = h; },
    view(yaw, pitch = .1) {
      cancelAnimationFrame(anim);
      let target = yaw; while (target - cam.yaw > Math.PI) target -= Math.PI * 2; while (target - cam.yaw < -Math.PI) target += Math.PI * 2;
      const y0 = cam.yaw, p0 = cam.pitch, t0 = performance.now(), dur = reduce ? 0 : 380;
      const step = now => { const k = dur ? Math.min(1, (now - t0) / dur) : 1, e = k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2; cam.yaw = y0 + (target - y0) * e; cam.pitch = p0 + (pitch - p0) * e; opts.changed(); if (k < 1) anim = requestAnimationFrame(step); };
      anim = requestAnimationFrame(step);
    }
  };
};
