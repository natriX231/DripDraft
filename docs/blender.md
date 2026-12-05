# Editing the 3D models in Blender

The 3D view loads one model per garment from `public/models/<product>-<model>.glb`, for example `tee-classic.glb` or `sneaker-high.glb`. The models in the repository are generated from the 2D outlines by `tools/models/build_models.py`. They are a solid base, and Blender is the place to make them look more like real cloth.

## How the models are set up

- **Units and axes.** The garment fits in a box from −1 to 1. In glTF the height is Y; Blender shows it as Z after import. The front of the garment faces +Z in glTF, which is −Y in Blender.
- **Two materials.** `Front` and `Back`. The app paints the front surface with the front 2D view and the back surface with the back view (for sneakers, the outer and inner side). Keep these material names.
- **UVs are planar projections, not an unwrap.** That is what lets a design drawn in 2D land in the same spot in 3D:
  - front: `u = (x + 1) / 2`, `v = (z + 1) / 2`
  - back: `u = (1 − x) / 2`, `v = (z + 1) / 2`
- **Budget.** Each model is about 5–9 thousand triangles. Stay under about 15 thousand triangles and under 65,000 vertices per material.

## Workflow

1. **Import.** File → Import → glTF 2.0, pick a file from `public/models/`.
2. **Preview the 2D layout (optional).** `tools/models/templates/` has the flat front and back textures of every model. In the Shading workspace, add an Image Texture node to the `Front` material with `<model>-front.png` and to `Back` with `<model>-back.png`, and connect it to Base Color. You now see the garment as the app paints it.
3. **Make it look like cloth.** Some options that work well:
   - Sculpt mode with the Cloth, Crease and Smooth brushes for folds at the elbows, armpits, waist and hem.
   - A Cloth simulation over a simple body or with pinned shoulders, then apply it.
   - Shrinkwrap or Lattice to adjust the overall shape.

   Two rules keep the 2D design aligned: seen from the front, the silhouette should stay close to the original outline, and the seam along the edge where front meets back should not move much.
4. **Keep it light.** If a modifier added a lot of geometry, use Decimate (Collapse) to get back to roughly 10 thousand triangles, then Shade Smooth or Shade Auto Smooth.
5. **Re-project the UVs.** Open the Scripting workspace, load `tools/models/blender/reproject_uvs.py`, select the garment and press Run Script.
6. **Export.** File → Export → glTF 2.0:
   - Format: glTF Binary (`.glb`)
   - Include: Selected Objects
   - Transform: +Y Up
   - Mesh: Apply Modifiers, UVs and Normals on
   - Materials: Export
   - Compression: off (the app does not decode Draco)

   Save over the original file in `public/models/`, keeping its name.
7. **Check it.** Run `npm run dev`, open the 3D view and pick the model. If the file cannot be read, the app falls back to the generated shape, so nothing breaks.

## Regenerating the base models

```bash
npm run models
```

This rebuilds the app, exports the outlines and regenerates every `.glb` in `public/models/`, overwriting edited files. Requires Python 3 with numpy, scipy, Pillow and scikit-image. The shapes and folds are set in the `PROFILES` table and the `folds()` function of `tools/models/build_models.py`.
