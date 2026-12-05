// Exports the garment outlines (the clip paths of every model and side) from the built app
// into tools/models/outlines.json, so the Python model builder uses exactly the 2D shapes.
// Run `npm run build` first.
import { writeFileSync } from 'node:fs';

// The specs create Path2D objects for a few decorative parts; a stub is enough here.
globalThis.Path2D = class {
  moveTo() {}
  lineTo() {}
  closePath() {}
  addPath() {}
};

const { PRODUCTS, GARMENTS } = await import('../../_site/js/garments/catalog.js');
const specs = {
  tee: (await import('../../_site/js/garments/tee.js')).teeSpec,
  hoodie: (await import('../../_site/js/garments/hoodie.js')).hoodieSpec,
  sneaker: (await import('../../_site/js/garments/sneaker.js')).sneakerSpec,
};

const out = {};
for (const prod of GARMENTS) {
  for (const type of PRODUCTS[prod].types) {
    out[`${prod}-${type}`] = {
      product: prod,
      sides: Object.fromEntries(PRODUCTS[prod].sides.map((side) => [side, specs[prod](type, side).clipD])),
    };
  }
}
writeFileSync(new URL('./outlines.json', import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
console.log(`Exported ${Object.keys(out).length} models`);
