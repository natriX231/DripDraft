// Minimal GLB (binary glTF 2.0) reader for garment models.
// Expects triangle primitives; a material whose name contains "back" is the back surface,
// everything else is the front. Node transforms are applied, missing normals are computed,
// missing UVs are projected from the front and back views like the generated models, and
// COLOR_0 (red channel) is read as baked ambient occlusion.
import { computeNormals, type SideMesh } from './mesh.js';

interface Accessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  normalized?: boolean;
}

interface Primitive {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number;
}

interface GltfNode {
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}

interface Gltf {
  accessors: Accessor[];
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
  meshes: { primitives: Primitive[] }[];
  materials?: { name?: string }[];
  nodes?: GltfNode[];
  scenes?: { nodes?: number[] }[];
  scene?: number;
}

type Mat = number[]; // column-major 4×4

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const IDENTITY: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function mul(a: Mat, b: Mat): Mat {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}

function localMatrix(n: GltfNode): Mat {
  if (n.matrix) return n.matrix;
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ];
}

export function parseGLB(buffer: ArrayBuffer): [SideMesh, SideMesh] {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file');
  let json: Gltf | null = null;
  let bin: ArrayBuffer | null = null;
  for (let off = 12; off + 8 <= view.byteLength; ) {
    const len = view.getUint32(off, true);
    const type = view.getUint32(off + 4, true);
    const start = off + 8;
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, start, len))) as Gltf;
    else if (type === 0x004e4942) bin = buffer.slice(start, start + len);
    off = start + len + (-len & 3);
  }
  if (!json || !bin) throw new Error('GLB without JSON or binary chunk');
  const gltf = json;
  const data = bin;

  const read = (index: number): Float32Array | Uint32Array => {
    const acc = gltf.accessors[index];
    const bv = gltf.bufferViews[acc.bufferView ?? 0];
    const comps = COMPONENTS[acc.type] ?? 1;
    const bytes = acc.componentType === 5126 || acc.componentType === 5125 ? 4 : acc.componentType === 5123 ? 2 : 1;
    const stride = bv.byteStride || comps * bytes;
    const base = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
    const dv = new DataView(data);
    const out = acc.componentType === 5126 ? new Float32Array(acc.count * comps) : new Uint32Array(acc.count * comps);
    for (let i = 0; i < acc.count; i++)
      for (let c = 0; c < comps; c++) {
        const at = base + i * stride + c * bytes;
        out[i * comps + c] =
          acc.componentType === 5126
            ? dv.getFloat32(at, true)
            : acc.componentType === 5125
              ? dv.getUint32(at, true)
              : acc.componentType === 5123
                ? dv.getUint16(at, true)
                : dv.getUint8(at);
      }
    return out;
  };

  const parts: {
    back: boolean;
    pos: number[];
    nor: number[] | null;
    uv: number[] | null;
    ao: number[] | null;
    ind: number[];
  }[] = [];
  const visit = (nodeIndex: number, parent: Mat) => {
    const node = gltf.nodes?.[nodeIndex];
    if (!node) return;
    const m = mul(parent, localMatrix(node));
    if (node.mesh !== undefined) {
      for (const prim of gltf.meshes[node.mesh].primitives) {
        if ((prim.mode ?? 4) !== 4 || prim.attributes.POSITION === undefined) continue;
        const name = gltf.materials?.[prim.material ?? -1]?.name ?? '';
        const back = /back/i.test(name) || (!name && parts.length === 1);
        const p = read(prim.attributes.POSITION);
        const pos: number[] = [];
        for (let i = 0; i < p.length; i += 3) {
          const [x, y, z] = [p[i], p[i + 1], p[i + 2]];
          pos.push(
            m[0] * x + m[4] * y + m[8] * z + m[12],
            m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14],
          );
        }
        let nor: number[] | null = null;
        if (prim.attributes.NORMAL !== undefined) {
          const nn = read(prim.attributes.NORMAL);
          nor = [];
          for (let i = 0; i < nn.length; i += 3) {
            const [x, y, z] = [nn[i], nn[i + 1], nn[i + 2]];
            const v = [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
            const l = Math.hypot(v[0], v[1], v[2]) || 1;
            nor.push(v[0] / l, v[1] / l, v[2] / l);
          }
        }
        const uv = prim.attributes.TEXCOORD_0 !== undefined ? Array.from(read(prim.attributes.TEXCOORD_0)) : null;
        let ao: number[] | null = null;
        if (prim.attributes.COLOR_0 !== undefined) {
          const acc = gltf.accessors[prim.attributes.COLOR_0];
          const comps = COMPONENTS[acc.type] ?? 1;
          const scale = acc.componentType === 5121 ? 1 / 255 : acc.componentType === 5123 ? 1 / 65535 : 1;
          const col = read(prim.attributes.COLOR_0);
          ao = [];
          for (let i = 0; i < col.length; i += comps) ao.push(col[i] * scale);
        }
        const ind = prim.indices !== undefined ? Array.from(read(prim.indices)) : [...Array(p.length / 3).keys()];
        parts.push({ back, pos, nor, uv, ao, ind });
      }
    }
    node.children?.forEach((c) => visit(c, m));
  };
  const roots = gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? (gltf.nodes ?? []).map((_, i) => i);
  roots.forEach((r) => visit(r, IDENTITY));

  const side = (back: boolean): SideMesh => {
    const chosen = parts.filter((q) => q.back === back);
    if (!chosen.length) throw new Error(`GLB has no ${back ? 'back' : 'front'} surface`);
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const ind: number[] = [];
    const ao: number[] = [];
    let haveNormals = true;
    for (const q of chosen) {
      const base = pos.length / 3;
      pos.push(...q.pos);
      if (q.nor) nor.push(...q.nor);
      else haveNormals = false;
      if (q.uv) {
        // glTF UVs have v pointing down; the viewer uploads textures flipped, so flip v back
        for (let i = 0; i < q.uv.length; i += 2) uv.push(q.uv[i], 1 - q.uv[i + 1]);
      } else {
        for (let i = 0; i < q.pos.length; i += 3)
          uv.push(back ? (1 - q.pos[i]) / 2 : (q.pos[i] + 1) / 2, (q.pos[i + 1] + 1) / 2);
      }
      if (q.ao) ao.push(...q.ao);
      else for (let i = 0; i < q.pos.length / 3; i++) ao.push(1);
      ind.push(...q.ind.map((v) => v + base));
    }
    if (pos.length / 3 > 65535) throw new Error('Model has too many vertices for 16-bit indices');
    const mesh: SideMesh = {
      pos: new Float32Array(pos),
      nor: new Float32Array(pos.length),
      uv: new Float32Array(uv),
      ind: new Uint16Array(ind),
      ao: new Float32Array(ao),
    };
    if (haveNormals) mesh.nor.set(nor);
    else computeNormals(mesh.pos, mesh.ind, mesh.nor);
    return mesh;
  };
  return [side(false), side(true)];
}
