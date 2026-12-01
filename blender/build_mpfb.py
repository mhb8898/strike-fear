"""MPFB (MakeHuman) humans for Strike Fear: skinned bodies on the game_engine skeleton.

Run headless (MPFB must be installed as a Blender extension):
    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P blender/build_mpfb.py

Writes assets/human2.glb (HumanM + HumanF armatures, each with a skinned Body mesh) and
assets/human2.json (joint measurements the pose code needs for grounding).

The skeleton is re-rested to the old rigid human's pose (arms straight down, legs straight), so the
joint angles in src/people.js keep meaning what they did.
"""
import json
import math
import os
import sys

import addon_utils
import bpy
from mathutils import Vector

addon_utils.enable("bl_ext.blender_org.mpfb", default_set=True)
from bl_ext.blender_org.mpfb.services.exportservice import ExportService  # noqa: E402
from bl_ext.blender_org.mpfb.services.humanservice import HumanService  # noqa: E402
from bl_ext.blender_org.mpfb.services.rigservice import RigService  # noqa: E402
from bl_ext.blender_org.mpfb.services.targetservice import TargetService  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "assets")

BODIES = {
    # name: macro overrides, target height of the top of the head (m), hair styles (game name -> MPFB asset)
    "HumanM": ({"gender": 1.0, "age": 0.5, "muscle": 0.55, "weight": 0.5}, 1.78,
               {"HairShort": "short02", "HairMohawk": "short04"}),
    "HumanF": ({"gender": 0.0, "age": 0.5, "muscle": 0.5, "weight": 0.5}, 1.68,
               {"HairLong": "long01", "HairBun": "ponytail01", "HairShort": "bob01"}),
}
# real clothes from the MakeHuman system pack: the suit is split into Shirt and Pants pieces (tinted per person)
OUTFIT = {"HumanM": ("male_casualsuit06", "shoes04"), "HumanF": ("female_casualsuit01", "shoes06")}

DATA = os.path.expanduser("~/Library/Application Support/Blender/5.2/extensions/.user/blender_org/mpfb/data")
TEX = os.path.join(HERE, "tex")  # processed textures, packed into the glb

# face parts every body wears: game name -> (MPFB asset type, folder, texture, material name)
FACE_PARTS = {
    "Eyes": ("Eyes", "eyes/low-poly/low-poly.mhclo", "eyes/materials/brown_eye.png", "Eye"),
    "Brows": ("Eyebrows", "eyebrows/eyebrow001/eyebrow001.mhclo", "eyebrows/eyebrow001/eyebrow001.png", "Brow"),
    "Lashes": ("Eyelashes", "eyelashes/eyelashes01/eyelashes01.mhclo", None, "Lash"),
    "Teeth": ("Teeth", "teeth/teeth_base/teeth_base.mhclo", "teeth/teeth_base/teeth.png", "Tooth"),
    "Tongue": ("Tongue", "tongue/tongue01/tongue01.mhclo", "tongue/tongue01/tongue01_diffuse.png", "Tongue"),
}



def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    addon_utils.enable("bl_ext.blender_org.mpfb", default_set=True)


def mat(name, color, rough=0.6):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Roughness"].default_value = rough
    return m


_IMAGES = {}  # one image per source file, shared by every material that uses it (Shirt/Pants of one suit)


def tex_mat(name, png, size=512, grey=False, alpha=False, color=(1, 1, 1), rough=0.6, floor=0.45):
    """A plain Principled material on one image, so it survives glTF export.
    grey: turn the image into light luminance only, so the game can tint it (hair, clothes)."""
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = mat(name, color, rough)
    key = (png, size, grey, floor)
    if png and key in _IMAGES:
        src = _IMAGES[key]
    elif png:
        import numpy as np
        src = bpy.data.images.load(png)
        if src.size[0] > size:
            src.scale(size, size)
        if grey:
            px = np.array(src.pixels[:]).reshape(-1, 4)
            lum = px[:, :3] @ np.array([0.3, 0.59, 0.11])
            hi = np.percentile(lum[px[:, 3] > 0.5], 95) if (px[:, 3] > 0.5).any() else 1
            lum = floor + (1 - floor) * np.clip(lum / max(hi, 1e-3), 0, 1)
            px[:, :3] = lum[:, None]
            src.pixels[:] = px.ravel()
        os.makedirs(TEX, exist_ok=True)
        src.filepath_raw = os.path.join(TEX, name + ".png")
        src.file_format = "PNG"
        src.save()
        _IMAGES[key] = src
    if png:
        nt = m.node_tree
        img = nt.nodes.new("ShaderNodeTexImage")
        img.image = src
        p = nt.nodes["Principled BSDF"]
        nt.links.new(img.outputs["Color"], p.inputs["Base Color"])
        if alpha:
            nt.links.new(img.outputs["Alpha"], p.inputs["Alpha"])
    if alpha:
        if hasattr(m, "surface_render_method"):
            m.surface_render_method = "DITHERED"
        m.use_backface_culling = False
    return m


def add_asset(body, kind, rel):
    before = set(bpy.data.objects)
    HumanService.add_mhclo_asset(os.path.join(DATA, rel), body, asset_type=kind, subdiv_levels=0, material_type="MAKESKIN")
    new = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    assert len(new) == 1, (rel, new)
    o = new[0]
    for md in list(o.modifiers):  # keep only the armature deform
        if md.type != "ARMATURE":
            o.modifiers.remove(md)
    return o


def aim_bone(pb, direction):
    """Pose a bone so it points along a world direction (rest world axes)."""
    rig = pb.id_data
    bpy.context.view_layer.update()
    cur = (rig.matrix_world.to_3x3() @ (pb.matrix.to_3x3() @ Vector((0, 1, 0)))).normalized()
    q = cur.rotation_difference(Vector(direction).normalized())
    world = rig.matrix_world.to_3x3() @ pb.matrix.to_3x3()
    new = q.to_matrix() @ world
    m = pb.matrix.copy()
    m3 = rig.matrix_world.to_3x3().inverted() @ new
    loc = m.translation.copy()
    m = m3.to_4x4()
    m.translation = loc
    pb.matrix = m
    bpy.context.view_layer.update()


def build_body(name, macro_over, top, hairs):
    macro = TargetService.get_default_macro_info_dict()
    macro.update(macro_over)
    body = HumanService.create_human(macro_detail_dict=macro)
    rig = HumanService.add_builtin_rig(body, "game_engine")
    parts = {}
    for game, (kind, rel, png, mname) in FACE_PARTS.items():
        parts[game] = (add_asset(body, kind, rel), png, mname)
    for game, folder in hairs.items():
        parts[game] = (add_asset(body, "Hair", f"hair/{folder}/{folder}.mhclo"),
                       os.path.join(DATA, f"hair/{folder}/{folder}_diffuse.png"), "Hair_" + folder)
    # teeth are barely seen and came as 4.5k verts: keep a fifth
    teeth = parts["Teeth"][0]
    dec = teeth.modifiers.new("Decimate", "DECIMATE")
    dec.ratio = 0.2
    bpy.context.view_layer.objects.active = teeth
    bpy.ops.object.modifier_move_to_index(modifier="Decimate", index=0)
    bpy.ops.object.modifier_apply(modifier="Decimate")
    suit_name, shoe_name = OUTFIT[name]
    suit = add_asset(body, "Clothes", f"clothes/{suit_name}/{suit_name}.mhclo")
    shoes = add_asset(body, "Clothes", f"clothes/{shoe_name}/{shoe_name}.mhclo")

    # old rest pose: legs straight down from the hips, arms hanging at the sides, forearms straight
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="POSE")
    P = rig.pose.bones
    for s in ("l", "r"):
        aim_bone(P[f"thigh_{s}"], (0, 0, -1))
        aim_bone(P[f"calf_{s}"], (0, 0, -1))
        sx = 1 if s == "l" else -1
        aim_bone(P[f"upperarm_{s}"], (0.08 * sx, 0, -1))
        aim_bone(P[f"lowerarm_{s}"], (0.03 * sx, -0.06, -1))
        aim_bone(P[f"hand_{s}"], (0.0, -0.05, -1))
    bpy.ops.object.mode_set(mode="OBJECT")
    RigService.apply_pose_as_rest_pose(rig)  # also bakes the macro targets
    ExportService.bake_modifiers_remove_helpers(body, bake_masks=True, remove_helpers=True)

    # scale so the head top lands at the wanted height, feet on the floor
    bpy.context.view_layer.update()
    zs = [(o.matrix_world @ v.co).z for o in (body, suit, shoes) for v in o.data.vertices]
    k = top / (max(zs) - min(zs))  # head top to shoe sole
    rig.scale = (k, k, k)
    bpy.context.view_layer.update()
    bpy.ops.object.select_all(action="DESELECT")
    rig.select_set(True)
    body.select_set(True)
    for o in [p[0] for p in parts.values()] + [suit, shoes]:
        o.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bpy.context.view_layer.update()
    zs = [(o.matrix_world @ v.co).z for o in (body, shoes) for v in o.data.vertices]
    rig.location.z -= min(zs)  # shoe soles on the floor
    bpy.context.view_layer.update()

    # the body is skin wherever the clothes leave it showing (MPFB already deleted what the clothes cover)
    skin = mat("Skin", (0.80, 0.58, 0.45), 0.55)
    skin.diffuse_color = (0.80, 0.58, 0.45, 1)
    body.data.materials.clear()
    body.data.materials.append(skin)
    W = rig.matrix_world
    Bn = rig.data.bones
    belt = (W @ Bn["spine_01"].head_local).z

    # the suit: one mesh and one texture; each loose piece is a top or a bottom by where it sits
    import bmesh
    stex = os.path.join(DATA, f"clothes/{suit_name}/{suit_name}_diffuse.png")
    suit.data.materials.clear()
    for n in ("Shirt", "Pants"):  # both on the same greyed texture, tinted separately in game (any Shirt_*/Pants_*)
        suit.data.materials.append(tex_mat(f"{n}_{suit_name}", stex, size=512, grey=True, floor=0.5, rough=0.85))
    bm = bmesh.new()
    bm.from_mesh(suit.data)
    seen, pieces = set(), []
    for f0 in bm.faces:
        if f0 in seen:
            continue
        stack, piece = [f0], []
        seen.add(f0)
        while stack:
            f = stack.pop()
            piece.append(f)
            for e in f.edges:
                for g in e.link_faces:
                    if g not in seen:
                        seen.add(g)
                        stack.append(g)
        pieces.append(piece)
    for piece in pieces:
        zs = [(suit.matrix_world @ v.co).z for f in piece for v in f.verts]
        top_piece = sum(zs) / len(zs) > belt
        for f in piece:
            f.material_index = 0 if top_piece else 1
    print("MPFB suit pieces", name, len(pieces), [round(sum((suit.matrix_world @ v.co).z for f in pc for v in f.verts) / sum(len(f.verts) for f in pc), 2) for pc in pieces][:12])
    bm.to_mesh(suit.data)
    bm.free()
    shoes.data.materials.clear()
    shoes.data.materials.append(tex_mat("Shoe_" + shoe_name, os.path.join(DATA, f"clothes/{shoe_name}/{shoe_name}_diffuse.png"), size=256, rough=0.5))
    for o in (suit, shoes):
        for g in list(o.vertex_groups):
            if g.name not in {b.name for b in rig.data.bones}:
                o.vertex_groups.remove(g)

    # drop unused vertex groups (helpers, joints) so the glTF skin only carries bone weights
    bones = {b.name for b in rig.data.bones}
    for g in list(body.vertex_groups):
        if g.name not in bones:
            body.vertex_groups.remove(g)
    for o, png, mname in parts.values():
        hair = mname.startswith("Hair")  # the game tints every Hair_* material
        m = tex_mat(mname, png and (png if os.path.isabs(png) else os.path.join(DATA, png)),
                    size=512 if hair else {"Eye": 256, "Brow": 256}.get(mname, 128), grey=hair, alpha=hair or mname in ("Brow", "Lash"),
                    color=(0.06, 0.04, 0.03) if mname == "Lash" else (1, 1, 1))
        o.data.materials.clear()
        o.data.materials.append(m)
        for g in list(o.vertex_groups):
            if g.name not in bones:
                o.vertex_groups.remove(g)
    for o in [body, rig, suit, shoes] + [p[0] for p in parts.values()]:
        o.name = o.data.name = ""
    rig.name, rig.data.name = name, name + "Rig"
    body.name, body.data.name = name + "Body", name + "Body"
    for game, (o, _, _) in parts.items():
        o.name = o.data.name = f"{game}_{name[-1]}"  # glTF names must be unique: HairLong_F, Eyes_M ...
    suit.name = suit.data.name = "Suit_" + name[-1]
    shoes.name = shoes.data.name = "Shoes_" + name[-1]

    # joint measurements for src/people.js (Blender z-up, metres, after scaling)
    B = rig.data.bones
    w = rig.matrix_world
    hip = (w @ B["thigh_l"].head_local)
    knee = (w @ B["calf_l"].head_local)
    ank = (w @ B["foot_l"].head_local)
    ball = (w @ B["ball_l"].tail_local)
    feet = [w @ v.co for v in shoes.data.vertices if (w @ v.co).x > 0]
    legs = [w @ v.co for o in (suit, body) for v in o.data.vertices]
    dims = {
        "hip": hip.z, "hipX": hip.x, "waist": (w @ B["spine_01"].head_local).z,
        "thigh": (hip - knee).length, "shin": (knee - ank).length, "sole": ank.z,
        "toe": max(ank.y - p.y for p in feet), "heel": max(p.y - ank.y for p in feet),
        "top": top, "verts": len(body.data.vertices),
        "head": (w @ B["head"].head_local).z,
        # how far the front of the knee (trouser surface) sits ahead of the knee joint: a kneeling body rests on it
        "kneeR": max(knee.y - p.y for p in legs if abs(p.z - knee.z) < 0.04 and p.x > 0.02),
        "sole": ank.z - min(p.z for p in feet) if False else ank.z,
    }
    return rig, [body, suit, shoes] + [p[0] for p in parts.values()], dims


def export(objs, path):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_apply=False,
        export_skins=True, export_animations=False, export_morph=True, export_morph_normal=False,
        export_yup=True, export_texcoords=True, export_normals=True,
        # small download: lossy WebP textures, Draco-compressed geometry (the game sets up DRACOLoader)
        export_image_format="WEBP", export_image_quality=80,
        export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=7,
    )


def main():
    reset()
    out, dims = [], {}
    for name, (macro, top, hairs) in BODIES.items():
        rig, meshes, d = build_body(name, macro, top, hairs)
        rig.location.x = 0  # both at the origin; the game picks one
        out += [rig] + meshes
        dims[name] = d
        print("MPFB built", name, json.dumps({k: round(v, 4) for k, v in d.items()}))
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, "human2.blend"))
    export(out, os.path.join(ASSETS, "human2.glb"))
    with open(os.path.join(ASSETS, "human2.json"), "w") as f:
        json.dump({k: {kk: round(vv, 4) for kk, vv in v.items()} for k, v in dims.items()}, f, indent=1)


main()
