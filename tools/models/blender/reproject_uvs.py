"""
DripDraft: re-project UVs after editing a garment model in Blender.

The app paints a model with two flat textures: the front view and the back view of the 2D
editor. So the UVs must be planar projections, not a regular unwrap:

    front faces:  u = (x + 1) / 2,  v = (z + 1) / 2
    back faces:   u = (1 - x) / 2,  v = (z + 1) / 2

(glTF's Y-up becomes Blender's Z-up on import, so the app's height axis is Blender Z.)

Faces whose material name contains "back" get the back projection; all other faces get the
front one. Run it in the Scripting workspace with the garment object selected, after sculpting
or simulating and before exporting.
"""
import bmesh
import bpy

obj = bpy.context.active_object
if obj is None or obj.type != "MESH":
    raise RuntimeError("Select the garment mesh first")

names = [(m.name.lower() if m else "") for m in obj.data.materials]
bm = bmesh.new()
bm.from_mesh(obj.data)
uv_layer = bm.loops.layers.uv.verify()
world = obj.matrix_world

for face in bm.faces:
    name = names[face.material_index] if face.material_index < len(names) else ""
    back = "back" in name
    for loop in face.loops:
        co = world @ loop.vert.co
        u = (1 - co.x) / 2 if back else (co.x + 1) / 2
        loop[uv_layer].uv = (u, (co.z + 1) / 2)

bm.to_mesh(obj.data)
bm.free()
obj.data.update()
print(f"DripDraft: UVs re-projected for {obj.name}")
