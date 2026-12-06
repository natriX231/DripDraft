// A small WebGL viewer: two textured surfaces (front and back), studio lighting,
// orbit / zoom / pinch controls, and CPU picking that returns 2D editor coordinates.
import { S } from '../core/util.js';
import { applyTranspose, multiply, perspective, rotation, toMat4, toNormalMatrix, translation } from './math.js';
import type { SideMesh } from './mesh.js';

export interface Hit {
  /** 0 = front surface, 1 = back surface */
  side: number;
  x: number;
  y: number;
}

export interface ViewerEvents {
  /** Return true if the editor uses the pointer; otherwise the drag orbits the camera. */
  down(hit: Hit | null): boolean;
  move(hit: Hit | null): void;
  up(): void;
  changed(): void;
}

const VERTEX = `
attribute vec3 p; attribute vec3 n; attribute vec2 t; attribute float a;
uniform mat4 mvp; uniform mat3 nm;
varying vec3 vn; varying vec2 vt; varying float va;
void main(){ vn = nm * n; vt = t; va = a; gl_Position = mvp * vec4(p, 1.0); }`;

const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vn; varying vec2 vt; varying float va;
uniform sampler2D tex;
float hash(vec2 q){ return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 q){
  vec2 i = floor(q); vec2 f = fract(q); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main(){
  vec3 c = texture2D(tex, vt).rgb;
  vec3 N = normalize(vn);
  bool inside = !gl_FrontFacing;
  if (inside) N = -N;
  vec3 key = normalize(vec3(-0.45, 0.65, 0.8));
  vec3 fill = normalize(vec3(0.75, 0.15, 0.45));
  float sky = 0.5 + 0.5 * N.y;
  float light = 0.40 + 0.12 * sky + 0.42 * max(dot(N, key), 0.0) + 0.16 * max(dot(N, fill), 0.0);
  // fine knit: two octaves of value noise, a few percent of brightness
  float knit = 0.6 * noise(vt * vec2(900.0, 1100.0)) + 0.4 * noise(vt * vec2(260.0, 320.0));
  float rim = pow(1.0 - clamp(N.z, 0.0, 1.0), 3.0) * 0.08;
  vec3 col = c * light * va * (0.965 + 0.07 * knit) + rim * va;
  if (inside) col *= 0.5;
  gl_FragColor = vec4(col, 1.0);
}`;

const SHADOW_VERTEX = `
attribute vec3 p; attribute vec2 t; uniform mat4 mvp; varying vec2 vt;
void main(){ vt = t; gl_Position = mvp * vec4(p, 1.0); }`;

const SHADOW_FRAGMENT = `
precision mediump float;
varying vec2 vt;
void main(){
  float r = length(vt * 2.0 - 1.0);
  float a = 0.32 * (1.0 - smoothstep(0.1, 1.0, r));
  gl_FragColor = vec4(0.0, 0.0, 0.0, a);
}`;

/** A model on the GPU; `cy` is the vertical centre of its bounding box, which the camera orbits. */
interface GpuModel {
  sides: GpuMesh[];
  floor: WebGLBuffer | null;
  cy: number;
}

interface GpuMesh {
  data: SideMesh;
  pos: WebGLBuffer;
  nor: WebGLBuffer;
  uv: WebGLBuffer;
  ind: WebGLBuffer;
  ao: WebGLBuffer | null;
  count: number;
}

export class Viewer {
  private readonly gl: WebGLRenderingContext;
  private readonly prog: WebGLProgram;
  private readonly attr: { p: number; n: number; t: number; a: number };
  private readonly uni: {
    mvp: WebGLUniformLocation | null;
    nm: WebGLUniformLocation | null;
    tex: WebGLUniformLocation | null;
  };
  private readonly textures: WebGLTexture[];
  private readonly shadowProg: WebGLProgram;
  private readonly meshes = new Map<string, GpuModel>();
  private current: GpuModel | null = null;
  private readonly cam = { yaw: 0.45, pitch: 0.12, dist: 3.1, fov: (35 * Math.PI) / 180 };
  private anim = 0;

  static create(canvas: HTMLCanvasElement, events: ViewerEvents): Viewer | null {
    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) return null;
    try {
      return new Viewer(canvas, gl, events);
    } catch {
      return null;
    }
  }

  private constructor(
    readonly canvas: HTMLCanvasElement,
    gl: WebGLRenderingContext,
    private readonly events: ViewerEvents,
  ) {
    this.gl = gl;
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) throw new Error('shader');
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const program = (vs: string, fs: string) => {
      const p = gl.createProgram();
      if (!p) throw new Error('program');
      gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(p, 0, 'p'); // keep position on attribute 0 (always enabled)
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link');
      return p;
    };
    const prog = program(VERTEX, FRAGMENT);
    this.prog = prog;
    this.shadowProg = program(SHADOW_VERTEX, SHADOW_FRAGMENT);
    this.attr = {
      p: gl.getAttribLocation(prog, 'p'),
      n: gl.getAttribLocation(prog, 'n'),
      t: gl.getAttribLocation(prog, 't'),
      a: gl.getAttribLocation(prog, 'a'),
    };
    this.uni = {
      mvp: gl.getUniformLocation(prog, 'mvp'),
      nm: gl.getUniformLocation(prog, 'nm'),
      tex: gl.getUniformLocation(prog, 'tex'),
    };
    this.textures = [0, 1].map(() => {
      const t = gl.createTexture();
      if (!t) throw new Error('texture');
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([255, 255, 255, 255]),
      );
      return t;
    });
    this.bindControls();
  }

  /** Uses a cached mesh for `key`, building it on first use. `floor` adds a soft contact shadow. */
  setModel(key: string, build: () => [SideMesh, SideMesh], floor = false): void {
    let m = this.meshes.get(key);
    if (!m) {
      const data = build();
      let y0 = Infinity;
      let y1 = -Infinity;
      for (const d of data)
        for (let i = 1; i < d.pos.length; i += 3) {
          y0 = Math.min(y0, d.pos[i]);
          y1 = Math.max(y1, d.pos[i]);
        }
      m = {
        sides: data.map((d) => this.upload(d)),
        floor: floor ? this.floorQuad(data[0]) : null,
        cy: Number.isFinite(y0) ? (y0 + y1) / 2 : 0,
      };
      this.meshes.set(key, m);
    }
    this.current = m;
  }

  /** Shows nothing until the next setModel (e.g. while a model file loads). */
  clear(): void {
    this.current = null;
  }

  /** A quad under the model, sized to its footprint, for the contact shadow. */
  private floorQuad(front: SideMesh): WebGLBuffer {
    const p = front.pos;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let z1 = 0;
    for (let i = 0; i < p.length; i += 3) {
      x0 = Math.min(x0, p[i]);
      x1 = Math.max(x1, p[i]);
      y0 = Math.min(y0, p[i + 1]);
      z1 = Math.max(z1, p[i + 2]);
    }
    const y = y0 - 0.004;
    const z = z1 * 1.6 + 0.06;
    const xa = x0 - 0.08;
    const xb = x1 + 0.08;
    const gl = this.gl;
    const b = gl.createBuffer();
    if (!b) throw new Error('buffer');
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([xa, y, -z, 0, 0, xb, y, -z, 1, 0, xa, y, z, 0, 1, xb, y, z, 1, 1]),
      gl.STATIC_DRAW,
    );
    return b;
  }

  private upload(data: SideMesh): GpuMesh {
    const gl = this.gl;
    const buffer = (src: BufferSource, target: number) => {
      const b = gl.createBuffer();
      if (!b) throw new Error('buffer');
      gl.bindBuffer(target, b);
      gl.bufferData(target, src, gl.STATIC_DRAW);
      return b;
    };
    return {
      data,
      pos: buffer(data.pos, gl.ARRAY_BUFFER),
      nor: buffer(data.nor, gl.ARRAY_BUFFER),
      uv: buffer(data.uv, gl.ARRAY_BUFFER),
      ind: buffer(data.ind, gl.ELEMENT_ARRAY_BUFFER),
      ao: data.ao ? buffer(data.ao, gl.ARRAY_BUFFER) : null,
      count: data.ind.length,
    };
  }

  setTexture(i: number, source: TexImageSource): void {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.textures[i]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  resize(w: number, h: number): void {
    this.canvas.width = w;
    this.canvas.height = h;
  }

  render(): void {
    const { gl, cam } = this;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!this.current) return;
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.prog);
    const r = rotation(cam.yaw, cam.pitch);
    const mvp = multiply(
      perspective(cam.fov, this.canvas.width / this.canvas.height, 0.1, 20),
      multiply(multiply(translation(0, 0, -cam.dist), toMat4(r)), translation(0, -this.current.cy, 0)),
    );
    if (this.current.floor) {
      gl.useProgram(this.shadowProg);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.shadowProg, 'mvp'), false, mvp);
      const lp = gl.getAttribLocation(this.shadowProg, 'p');
      const lt = gl.getAttribLocation(this.shadowProg, 't');
      gl.bindBuffer(gl.ARRAY_BUFFER, this.current.floor);
      gl.enableVertexAttribArray(lp);
      gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(lt);
      gl.vertexAttribPointer(lt, 2, gl.FLOAT, false, 20, 12);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disableVertexAttribArray(lt);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.useProgram(this.prog);
    }
    gl.uniformMatrix4fv(this.uni.mvp, false, mvp);
    gl.uniformMatrix3fv(this.uni.nm, false, toNormalMatrix(r));
    gl.uniform1i(this.uni.tex, 0);
    gl.activeTexture(gl.TEXTURE0);
    this.current.sides.forEach((m, i) => {
      gl.bindTexture(gl.TEXTURE_2D, this.textures[i]);
      const attrib = (loc: number, buf: WebGLBuffer, size: number) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      };
      attrib(this.attr.p, m.pos, 3);
      attrib(this.attr.n, m.nor, 3);
      attrib(this.attr.t, m.uv, 2);
      if (this.attr.a >= 0) {
        if (m.ao) attrib(this.attr.a, m.ao, 1);
        else {
          gl.disableVertexAttribArray(this.attr.a);
          gl.vertexAttrib1f(this.attr.a, 1);
        }
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ind);
      gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
    });
  }

  /** Möller–Trumbore ray casting against both surfaces; returns 2D editor coordinates of the hit. */
  raycast(clientX: number, clientY: number): Hit | null {
    if (!this.current) return null;
    const { cam } = this;
    const rc = this.canvas.getBoundingClientRect();
    const nx = ((clientX - rc.left) / rc.width) * 2 - 1;
    const ny = 1 - ((clientY - rc.top) / rc.height) * 2;
    const t = Math.tan(cam.fov / 2);
    const r = rotation(cam.yaw, cam.pitch);
    const o = applyTranspose(r, [0, 0, cam.dist]);
    o[1] += this.current.cy;
    const d = applyTranspose(r, [nx * t * (rc.width / rc.height), ny * t, -1]);
    let best: Hit | null = null;
    let bestT = Infinity;
    this.current.sides.forEach(({ data }, side) => {
      const P = data.pos;
      const I = data.ind;
      for (let q = 0; q < I.length; q += 3) {
        const a = I[q] * 3;
        const b = I[q + 1] * 3;
        const c = I[q + 2] * 3;
        const e1x = P[b] - P[a];
        const e1y = P[b + 1] - P[a + 1];
        const e1z = P[b + 2] - P[a + 2];
        const e2x = P[c] - P[a];
        const e2y = P[c + 1] - P[a + 1];
        const e2z = P[c + 2] - P[a + 2];
        const px = d[1] * e2z - d[2] * e2y;
        const py = d[2] * e2x - d[0] * e2z;
        const pz = d[0] * e2y - d[1] * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-9) continue;
        const inv = 1 / det;
        const tx = o[0] - P[a];
        const ty = o[1] - P[a + 1];
        const tz = o[2] - P[a + 2];
        const u = (tx * px + ty * py + tz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y;
        const qy = tz * e1x - tx * e1z;
        const qz = tx * e1y - ty * e1x;
        const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (dist > 0 && dist < bestT) {
          bestT = dist;
          const T = data.uv;
          const ia = I[q] * 2;
          const ib = I[q + 1] * 2;
          const ic = I[q + 2] * 2;
          const w = 1 - u - v;
          best = {
            side,
            x: (T[ia] * w + T[ib] * u + T[ic] * v) * S,
            y: (1 - (T[ia + 1] * w + T[ib + 1] * u + T[ic + 1] * v)) * S,
          };
        }
      }
    });
    return best;
  }

  /** Animates the camera to a yaw angle. */
  turnTo(yaw: number, pitch = 0.1): void {
    cancelAnimationFrame(this.anim);
    const { cam } = this;
    let target = yaw;
    while (target - cam.yaw > Math.PI) target -= Math.PI * 2;
    while (target - cam.yaw < -Math.PI) target += Math.PI * 2;
    const y0 = cam.yaw;
    const p0 = cam.pitch;
    const t0 = performance.now();
    const dur = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 380;
    const step = (now: number) => {
      const k = dur ? Math.min(1, (now - t0) / dur) : 1;
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      cam.yaw = y0 + (target - y0) * e;
      cam.pitch = p0 + (pitch - p0) * e;
      this.events.changed();
      if (k < 1) this.anim = requestAnimationFrame(step);
    };
    this.anim = requestAnimationFrame(step);
  }

  private bindControls(): void {
    const { canvas, cam, events } = this;
    const pointers = new Map<number, { x: number; y: number }>();
    let mode: 'app' | 'orbit' | 'pinch' | null = null;
    let last = { x: 0, y: 0 };
    let pinch0 = 0;
    let dist0 = 0;
    const zoom = (d: number) => {
      cam.dist = Math.min(6, Math.max(1.4, d));
      events.changed();
    };
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        if (mode === 'app') events.up();
        mode = 'pinch';
        const [a, b] = [...pointers.values()];
        pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
        dist0 = cam.dist;
        return;
      }
      last = { x: e.clientX, y: e.clientY };
      mode = e.button === 2 ? 'orbit' : events.down(this.raycast(e.clientX, e.clientY)) ? 'app' : 'orbit';
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (mode === 'pinch' && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        zoom((dist0 * pinch0) / Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)));
      } else if (mode === 'orbit') {
        cam.yaw += (e.clientX - last.x) * 0.01;
        cam.pitch = Math.max(-1.2, Math.min(1.2, cam.pitch + (e.clientY - last.y) * 0.01));
        last = { x: e.clientX, y: e.clientY };
        events.changed();
      } else if (mode === 'app') events.move(this.raycast(e.clientX, e.clientY));
    });
    const end = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (mode === 'app') events.up();
      if (!pointers.size || mode === 'pinch') mode = null;
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        zoom(cam.dist * (e.deltaY > 0 ? 1.08 : 1 / 1.08));
      },
      { passive: false },
    );
  }
}
