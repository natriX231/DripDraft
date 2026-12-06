# DripDraft

A browser-based clothing and sneaker customizer. Paint with nine brush types, add stickers and text, recolor garment parts, try a design on a photo of your own item, and preview the result on a 3D model you can rotate and paint on.

Written in TypeScript with no runtime dependencies: Canvas 2D for the editor and a hand-written WebGL renderer for 3D.

**Live demo:** https://natrix231.github.io/DripDraft/

![DripDraft editor: a T-shirt with stickers and text](docs/screenshots/editor-2d.png)

## Features

- **Garments and models.** T-shirt (classic, oversized, long sleeve, tank top), hoodie (pullover, zip-up, sweatshirt), sneakers (low-top, high-top, slip-on). Front and back for apparel, outer and inner side for sneakers.
- **Sizes.** XS–XXL for apparel, EU 36–46 for sneakers. The size shows on the garment label and in the print file name.
- **Nine brushes:** basic, marker, spray, neon, nib, stitches, rainbow, drips and confetti, plus an eraser and per-part fill.
- **Stickers and text.** 12 built-in stickers and your own: upload a picture, the background is removed and a white die-cut border is added. Text in six fonts with Cyrillic support and an optional outline. Every object can be moved, rotated, scaled, flipped and reordered.
- **My photo.** Upload a photo of your own item: the background is cut out, fabric folds show through the design, and the item can be recolored.
- **3D preview.** Rotate, zoom and paint directly on the model. Each garment has an optimized model (about 5–15 thousand triangles) with open neck, hem and cuffs, a real 3D hood and lofted sneakers, folds, baked shading and UVs that match the 2D views, ready to refine in Blender.
- **Export.** A 1600×1600 image for social media and a print-ready file of the print area (transparent PNG, up to 2400 px) for print-on-demand services.
- **Comfort.** Undo and redo, autosave in the browser, keyboard shortcuts, mobile layout, English and Russian interface.
- **Accounts (beta).** Sign in with an email link, save designs to your account, share them by link or publish them to a moderated gallery, and send print requests. An admin panel manages users, Pro plans, moderation, orders and the premium catalog. Runs on Supabase; see [docs/backend.md](docs/backend.md).
- **Private and locked down.** No accounts, cookies or trackers; fonts are self-hosted, so the page talks to no other site. A strict Content-Security-Policy, validated uploads and saved data, and a pinned, least-privilege build pipeline. See [docs/security.md](docs/security.md).

| 3D preview | Nine brush types |
|---|---|
| ![3D T-shirt](docs/screenshots/view-3d.png) | ![All brushes on the back of a T-shirt](docs/screenshots/brushes.png) |
| ![3D high-top sneaker](docs/screenshots/sneaker-3d.png) | <img src="docs/screenshots/mobile.png" alt="Mobile layout" width="260"> |

## How it works

- **Garments are code.** Each model is a set of vector parts (`Path2D`): body, sleeves, collar, sole and so on. Any part can be recolored, and the design is clipped exactly to the garment. In 2D, depth comes from translucent shading and fold layers blended with `multiply`.
- **Layers.** Brush strokes live in their own canvas; stickers, text and images are objects with position, scale and rotation. A stroke in progress is drawn into temporary layers and merged when it ends, so the marker does not darken where it overlaps itself and neon glows evenly.
- **3D without libraries.** A hand-written WebGL viewer renders the garment with the 2D views as textures, so everything drawn shows up in 3D, and a click on the model is ray-cast back to 2D coordinates, so painting and moving stickers work directly on the 3D view.
- **Models from the 2D outlines.** `tools/models/build_models.py` turns the outlines into GLB models. Garment bodies are inflated from the outline: a signed distance field (Felzenszwalb–Huttenlocher), adaptive Poisson-disk sampling and Delaunay triangulation (dense at the edges, sparse inside), round cross-sections sized by the local half-width so sleeves become tubes and the torso an oval, openings at the neck, hem, cuffs and armholes, procedural folds displaced in depth only so the silhouette stays the 2D one. Hoods and sneakers are built as real 3D forms: the hood is an ellipsoid shell with a face opening, a peak, a drape over the shoulders and a rolled rim; a sneaker is lofted along its outline as a rounded last with a collar opening and a padded collar on a flat sole slab. Ambient occlusion is baked into vertex colours, and the UVs are front and back planar projections that match the editor exactly. If a model file is missing, the viewer builds an inflated shape at runtime. See [docs/blender.md](docs/blender.md) for editing the models in Blender.
- **Background removal.** A flood fill from the image edges by background colour, with an adjustable threshold. For item photos a luminance map is also built and multiplied over the design so fabric folds show through the print.

## Project structure

```
public/            static files: index.html, css/, self-hosted fonts/, _headers, .well-known/security.txt
src/
  main.ts          entry point: wiring, restore, render loop
  state.ts         editor state, undo history, persistence, sample design
  ui.ts            panel, header, dialogs, keyboard shortcuts
  render.ts        drawing garments, designs and selection; hit-testing
  input.ts         pointer handling shared by the 2D canvas and the 3D view
  actions.ts       editor actions used by the panel and the pointer handlers
  brushes.ts       brush engine
  stickers.ts      built-in vector stickers
  imaging.ts       image loading, background removal, die-cut borders
  photo.ts         "My photo" mode
  exporter.ts      export dialog and downloads
  i18n.ts          English and Russian strings
  sanitize.ts      validation of saved and loaded designs
  cloud/           Supabase client, saved designs, sharing, orders and the account UI
  admin/           admin panel (public/admin.html)
  fonts.ts         fonts available for text
  editor3d.ts      bridge between the editor and the 3D viewer
  garments/        catalog and the tee, hoodie and sneaker models
  view3d/          WebGL viewer, GLB loader, runtime mesh fallback, matrix helpers
public/models/     GLB garment models loaded by the 3D view
scripts/           zero-dependency build and dev server
tools/models/      model builder (Python), outline export, Blender helper, UV templates
supabase/          database schema with Row Level Security (migrations) and its tests
docs/              screenshots, the Blender guide, security notes and the backend guide
```

## Development

Requires Node.js 20 or newer.

```bash
npm install
npm run dev        # http://localhost:5173, recompiles on change
npm run build      # outputs the static site to _site/
npm run typecheck
npm run format
npm run models     # regenerate public/models/*.glb (needs Python 3 with numpy, scipy, Pillow, scikit-image)
python3 supabase/tests/run.py   # database security tests (needs PostgreSQL binaries)
```

Every push to `main` is type-checked, built and deployed to GitHub Pages by `.github/workflows/deploy.yml`.

## Roadmap

- Accounts, cloud saves, shareable design links and a public gallery.
- Admin panel and premium features on Supabase: the database schema and its security tests are in `supabase/`, the plan in [docs/backend.md](docs/backend.md).
- Ordering through a print-on-demand API (Printful or Printify).
- A shared, moderated sticker library.
- Hand-refined Blender versions of the garment models (cloth folds, fitted shapes).

## О проекте (RU)

DripDraft — браузерный редактор кастома одежды и кроссовок: кисти, наклейки, текст, перекраска частей, примерка на фото своей вещи и 3D-просмотр. Интерфейс переключается на русский кнопкой RU в шапке.

## License

[MIT](LICENSE)
