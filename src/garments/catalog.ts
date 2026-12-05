// Product catalog: models, sizes, sides, default colours, and cached garment definitions.
import type { GarmentDef, GarmentId, PhotoDef, ProductId, SideSpec } from '../core/types.js';
import { P, join } from '../core/util.js';
import { has, t } from '../i18n.js';
import { hoodieSpec } from './hoodie.js';
import { sneakerSpec } from './sneaker.js';
import { teeSpec } from './tee.js';

export interface ProductInfo {
  types: string[];
  sizes: string[];
  defaultSize: string;
  sides: string[];
  colors: Record<string, string>;
}

const APPAREL_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];

export const PRODUCTS: Record<ProductId, ProductInfo> = {
  tee: {
    types: ['classic', 'oversize', 'long', 'tank'],
    sizes: APPAREL_SIZES,
    defaultSize: 'M',
    sides: ['front', 'back'],
    colors: { body: '#ffffff', sleeves: '#141414', collar: '#141414', cuffs: '#141414' },
  },
  hoodie: {
    types: ['hoodie', 'zip', 'sweat'],
    sizes: APPAREL_SIZES,
    defaultSize: 'M',
    sides: ['front', 'back'],
    colors: {
      body: '#2340d8',
      sleeves: '#2340d8',
      hood: '#2340d8',
      pocket: '#2340d8',
      cuffs: '#ffd400',
      band: '#ffd400',
      strings: '#ffffff',
      zip: '#cfcfcf',
      collar: '#ffd400',
    },
  },
  sneaker: {
    types: ['low', 'high', 'slip'],
    sizes: ['36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46'],
    defaultSize: '42',
    sides: ['out', 'in'],
    colors: {
      upper: '#ffffff',
      toe: '#ffffff',
      heel: '#141414',
      side: '#ff2e74',
      eyestay: '#141414',
      collar: '#ffd400',
      tongue: '#ffffff',
      tab: '#ffd400',
      laces: '#ffffff',
      mid: '#ffffff',
      out: '#1a1a1a',
    },
  },
  photo: { types: [], sizes: [], defaultSize: '', sides: ['photo'], colors: { tint: '#ffffff' } },
};

export const GARMENTS: GarmentId[] = ['tee', 'hoodie', 'sneaker'];

const SPECS: Record<GarmentId, (type: string, side: string) => SideSpec> = {
  tee: teeSpec,
  hoodie: hoodieSpec,
  sneaker: sneakerSpec,
};

const cache = new Map<string, GarmentDef>();

export function garmentDef(prod: GarmentId, type: string, side: string): GarmentDef {
  const key = `${prod}-${type}-${side}`;
  let def = cache.get(key);
  if (!def) {
    const spec = SPECS[prod](type, side);
    def = {
      photo: false,
      parts: spec.parts.map((p) => ({
        id: p.id,
        key: p.ref ?? p.id,
        path: p.path ?? P(p.d ?? ''),
        dark: p.dark,
        nofill: p.nofill,
      })),
      clip: join(spec.clipD.map(P)),
      pa: spec.pa,
      shade: spec.shade,
      detail: spec.detail,
      label: spec.label ?? null,
      mirror: !!spec.mirror,
      ctr: spec.ctr ?? { x: 500, y: 500 },
    };
    cache.set(key, def);
  }
  return def;
}

export const PHOTO_DEF: PhotoDef = { photo: true, parts: [], ctr: { x: 500, y: 500 }, mirror: false };

/** Part name with per-model overrides, e.g. the slip-on "eyestay" is its elastic gore. */
export function partName(prod: ProductId, type: string, key: string): string {
  const special = `part.${prod}.${type}.${key}`;
  return has(special) ? t(special) : t(`part.${key}`);
}
