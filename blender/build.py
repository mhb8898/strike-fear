"""Strike Fear — asset builder.

Run headless:
  /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P blender/build.py

Builds four assets, each saved as .blend (blender/) and .glb (assets/):
  human  - a person made of rigid named parts, origins at the joints
  pin    - the giant living bowling pin (the bowler) + a spectator pin
  ball   - the bowling ball
  alley  - lane, gutters, pit, pinsetter hood, walls, bleachers

Conventions: 1 unit = 1 m. Blender -Y becomes glTF +Z (toward the camera / bowler).
The lane runs along Blender +Y, so it runs along glTF -Z, away from the bowler.
Humans face the bowler (Blender -Y). The bowler faces down the lane (Blender +Y).
"""
import bpy, bmesh, math, os, sys
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
ASSETS = os.path.join(ROOT, "assets")
os.makedirs(ASSETS, exist_ok=True)


# ---------------------------------------------------------------- helpers
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mat(name, color, rough=0.6, metal=0.0, emit=None, emit_strength=2.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*color, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    if emit:
        p.inputs["Emission Color"].default_value = (*emit, 1)
        p.inputs["Emission Strength"].default_value = emit_strength
    m.diffuse_color = (*color, 1)
    return m


def finish(o, material=None, smooth=True):
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    if material:
        o.data.materials.clear()
        o.data.materials.append(material)
    if smooth:
        bpy.ops.object.shade_smooth()
    return o


def sphere(loc, r, material=None, scale=(1, 1, 1), seg=24, rings=16, smooth=True):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=rings, radius=r, location=loc)
    o = bpy.context.active_object
    o.scale = scale
    return finish(o, material, smooth)


def cyl(loc, r, depth, material=None, rot=(0, 0, 0), verts=20, scale=(1, 1, 1), smooth=True, r2=None):
    if r2 is None:
        bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=loc, rotation=rot)
    else:
        bpy.ops.mesh.primitive_cone_add(vertices=verts, radius1=r, radius2=r2, depth=depth, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.scale = scale
    return finish(o, material, smooth)


def box(loc, size, material=None, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.scale = size
    return finish(o, material, smooth=False)


def join(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    o = bpy.context.active_object
    o.name = name
    o.data.name = name
    return o


def set_origin(o, pt):
    bpy.context.scene.cursor.location = pt
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
    bpy.context.scene.cursor.location = (0, 0, 0)


def parent(child, par):
    # A freshly created object's matrix_world is stale (identity) until the view layer updates. Without this an
    # empty made at the waist was re-parented to the floor, and the whole upper body pivoted around the feet.
    bpy.context.view_layer.update()
    m = child.matrix_world.copy()
    child.parent = par
    child.matrix_world = m


def empty(name, loc=(0, 0, 0)):
    o = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(o)
    o.location = loc
    return o


def lathe(name, profile, segs=40, material=None):
    """profile: list of (radius, z) from bottom to top. Revolve around Z."""
    verts, faces = [], []
    n = len(profile)
    for (r, z) in profile:
        for s in range(segs):
            a = 2 * math.pi * s / segs
            verts.append((r * math.cos(a), r * math.sin(a), z))
    for i in range(n - 1):
        for s in range(segs):
            a = i * segs + s
            b = i * segs + (s + 1) % segs
            faces.append((a, b, b + segs, a + segs))
    # caps
    verts.append((0, 0, profile[0][1]))
    verts.append((0, 0, profile[-1][1]))
    bc, tc = len(verts) - 2, len(verts) - 1
    for s in range(segs):
        faces.append((bc, (s + 1) % segs, s))
        top = (n - 1) * segs
        faces.append((tc, top + s, top + (s + 1) % segs))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    if material:
        me.materials.append(material)
    for p in me.polygons:
        p.use_smooth = True
    return o


def loft(name, rings, segs=24, material=None):
    """Stack of ellipses along Z. rings: (z, rx, ry[, cx, cy]) from bottom to top, capped at both ends."""
    verts, faces = [], []
    n = len(rings)
    for ring in rings:
        z, rx, ry = ring[:3]
        cx, cy = (ring[3], ring[4]) if len(ring) > 3 else (0.0, 0.0)
        for s in range(segs):
            a = 2 * math.pi * s / segs
            verts.append((cx + rx * math.cos(a), cy + ry * math.sin(a), z))
    for i in range(n - 1):
        for s in range(segs):
            a = i * segs + s
            b = i * segs + (s + 1) % segs
            faces.append((a, b, b + segs, a + segs))
    b0, t0 = rings[0], rings[-1]
    verts.append(((b0[3] if len(b0) > 3 else 0), (b0[4] if len(b0) > 3 else 0), b0[0]))
    verts.append(((t0[3] if len(t0) > 3 else 0), (t0[4] if len(t0) > 3 else 0), t0[0]))
    bc, tc = len(verts) - 2, len(verts) - 1
    for s in range(segs):
        faces.append((bc, (s + 1) % segs, s))
        top = (n - 1) * segs
        faces.append((tc, top + s, top + (s + 1) % segs))
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.update()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    if material:
        me.materials.append(material)
    for p in me.polygons:
        p.use_smooth = True
    return o


def limb(x, y, pts, material, segs=16, round_top=True, round_bot=True):
    """A tapered, rounded limb segment hanging along Z. pts: (z, rx, ry[, cx, cy]) from top to bottom."""
    pts = [tuple(p) + (0.0, 0.0) * (len(p) == 3) for p in pts]
    rings = []
    if round_bot:
        z, rx, ry, cx, cy = pts[-1]
        for a in (75, 50, 25):
            c, sn = math.cos(math.radians(a)), math.sin(math.radians(a))
            rings.append((z - rx * sn, rx * c, ry * c, cx, cy))
    rings += reversed(pts)
    if round_top:
        z, rx, ry, cx, cy = pts[0]
        for a in (25, 50, 75):
            c, sn = math.cos(math.radians(a)), math.sin(math.radians(a))
            rings.append((z + rx * sn, rx * c, ry * c, cx, cy))
    rings = [(z, rx, ry, cx + x, cy + y) for (z, rx, ry, cx, cy) in rings]
    return loft("limb", rings, segs=segs, material=material)


def pin_profile(h):
    """Bowling-pin silhouette, (radius, z) pairs for a pin of height h."""
    pts = [  # normalized (radius/height, z/height), from a regulation pin
        (0.000, 0.000), (0.075, 0.000), (0.098, 0.03), (0.128, 0.10), (0.148, 0.18),
        (0.157, 0.26), (0.153, 0.33), (0.135, 0.42), (0.104, 0.52), (0.074, 0.61),
        (0.060, 0.67), (0.059, 0.71), (0.066, 0.76), (0.078, 0.82), (0.083, 0.87),
        (0.078, 0.92), (0.062, 0.96), (0.036, 0.99), (0.000, 1.000),
    ]
    out = []
    for r, z in pts:
        out.append((max(r * h, 0.0005), z * h))
    return out


def assign_band(o, z0, z1, mat_index):
    for p in o.data.polygons:
        zc = sum((o.data.vertices[v].co.z for v in p.vertices)) / len(p.vertices)
        if z0 <= zc <= z1:
            p.material_index = mat_index


def export(name, root_objs=None):
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, f"{name}.blend"))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(ASSETS, f"{name}.glb"),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        use_selection=False,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
    )
    print(f"[build] exported {name}.glb")


# ---------------------------------------------------------------- human
def build_human():
    reset()
    skin = mat("Skin", (0.80, 0.58, 0.45), 0.55)
    shirt = mat("Shirt", (0.75, 0.75, 0.75), 0.8)  # tinted per-human in game
    pants = mat("Pants", (0.12, 0.13, 0.18), 0.85)
    shoe = mat("Shoe", (0.05, 0.04, 0.04), 0.5)
    hair = mat("Hair", (0.10, 0.07, 0.05), 0.7)  # tinted per-human in game
    eyew = mat("EyeWhite", (0.95, 0.95, 0.92), 0.3)
    pupil = mat("Pupil", (0.02, 0.02, 0.02), 0.2)
    mouth = mat("Mouth", (0.18, 0.02, 0.03), 0.6)
    tooth = mat("Tooth", (0.92, 0.90, 0.82), 0.4)
    brow = mat("Brow", (0.08, 0.05, 0.04), 0.8)

    leather = mat("Leather", (0.05, 0.03, 0.02), 0.45)
    buckle = mat("Buckle", (0.75, 0.62, 0.25), 0.3, metal=0.9)

    root = empty("Human")

    # Joint heights. The game mirrors these (src/people.js: HIP, THIGH, SHIN ...).
    HIP, KNEE, ANKLE = 0.90, 0.49, 0.08
    SHO, ELB = 1.37, 1.10
    LX, AX = 0.092, 0.232

    # legs: thigh (origin hip) > shin (origin knee) > foot (origin ankle)
    for side, sx in (("L", 1), ("R", -1)):
        x = LX * sx
        thigh = limb(x, 0, [(HIP, 0.094, 0.098), (0.76, 0.084, 0.09), (KNEE + 0.02, 0.063, 0.067)], pants)
        thigh.name = f"Leg{side}"
        set_origin(thigh, (x, 0, HIP))
        parent(thigh, root)

        calf = limb(x, 0, [(KNEE, 0.063, 0.067), (0.39, 0.058, 0.068, 0.0, 0.008), (0.16, 0.046, 0.050), (0.10, 0.048, 0.052)],
                    pants, round_bot=False)
        sock = cyl((x, 0, 0.10), 0.036, 0.06, skin)
        shin = join([calf, sock], f"Shin{side}")
        set_origin(shin, (x, 0, KNEE))
        parent(shin, thigh)

        toe = sphere((x, -0.065, 0.05), 1, shoe, scale=(0.052, 0.125, 0.058))
        heel = sphere((x, 0.02, 0.055), 1, shoe, scale=(0.047, 0.065, 0.07))
        sole = box((x, -0.05, 0.011), (0.098, 0.25, 0.022), leather)
        for o in (toe, heel):
            for v in o.data.vertices:  # flat underside, resting on the sole
                v.co.z = max(v.co.z, 0.012 - o.location.z)
        foot = join([toe, heel, sole], f"Foot{side}")
        set_origin(foot, (x, 0, ANKLE))
        parent(foot, shin)

    # hips stay with the legs; the chest bends above them at the waist.
    # Both are plain meshes under unscaled nodes, so the game can widen them without shearing the limbs.
    WAIST = 1.0
    pelvis = loft("Pelvis", [
        (0.79, 0.060, 0.070), (0.83, 0.125, 0.095), (0.90, 0.172, 0.112), (0.97, 0.166, 0.110), (0.99, 0.160, 0.107),
        (1.03, 0.135, 0.090), (1.06, 0.085, 0.058),  # dome tucked up inside the shirt, shows as waistband when they bend
    ], segs=28, material=pants)
    belt = loft("Belt", [(0.965, 0.170, 0.113), (0.97, 0.174, 0.117), (1.0, 0.166, 0.112), (1.005, 0.160, 0.108)], segs=28, material=leather)
    bk = box((0, -0.116, 0.985), (0.05, 0.012, 0.04), buckle)
    hips = join([pelvis, belt, bk], "Hips")
    set_origin(hips, (0, 0, HIP))
    parent(hips, root)

    torso = empty("Torso", (0, 0, WAIST))
    parent(torso, root)
    body = loft("Body", [
        (0.92, 0.095, 0.065), (0.95, 0.135, 0.090), (0.985, 0.150, 0.100),  # shirt tail, tucked into the trousers
        (1.03, 0.150, 0.101), (1.10, 0.152, 0.102), (1.20, 0.172, 0.115, 0, -0.008),
        (1.29, 0.186, 0.121, 0, -0.012), (1.35, 0.192, 0.112, 0, -0.006), (1.39, 0.19, 0.094), (1.415, 0.15, 0.082),
        (1.43, 0.100, 0.072), (1.455, 0.062, 0.058),
    ], segs=28, material=shirt)
    collar = loft("Collar", [(1.435, 0.085, 0.07), (1.44, 0.09, 0.076), (1.475, 0.068, 0.064), (1.48, 0.058, 0.055)], segs=20, material=shirt)
    neck = limb(0, 0.005, [(1.53, 0.05, 0.052), (1.42, 0.054, 0.056)], skin, round_top=False, round_bot=False)
    body = join([body, collar, neck], "Body")
    set_origin(body, (0, 0, WAIST))
    parent(body, torso)

    # arms: upper (origin shoulder) > forearm with the hand (origin elbow)
    for side, sx in (("L", 1), ("R", -1)):
        x = AX * sx
        shoulder = sphere((x, 0, SHO), 0.062, shirt)
        upper = limb(x, 0, [(SHO, 0.057, 0.059), (ELB + 0.01, 0.047, 0.049)], shirt)
        arm = join([shoulder, upper], f"Arm{side}")
        set_origin(arm, (x, 0, SHO))
        parent(arm, torso)

        fore = limb(x, 0, [(ELB, 0.045, 0.047), (1.02, 0.043, 0.046), (0.875, 0.030, 0.034)], skin)
        palm = sphere((x, -0.004, 0.815), 1, skin, scale=(0.021, 0.042, 0.052), seg=16, rings=10)
        fingers = sphere((x - 0.004 * sx, -0.002, 0.768), 1, skin, scale=(0.017, 0.038, 0.046), seg=16, rings=10)
        thumb = sphere((x - 0.006 * sx, -0.046, 0.80), 1, skin, scale=(0.014, 0.015, 0.034), seg=12, rings=8)
        fa = join([fore, palm, fingers, thumb], f"Fore{side}")
        set_origin(fa, (x, 0, ELB))
        parent(fa, arm)

    # head: origin at neck
    hc = Vector((0, 0, 1.60))
    skull = sphere(hc, 0.14, skin, scale=(0.90, 0.99, 1.10))
    ears = [sphere((0.126 * s, 0.012, 1.60), 0.035, skin, scale=(0.45, 0.9, 1.25)) for s in (1, -1)]
    nose = sphere((0, -0.142, 1.59), 0.025, skin, scale=(0.75, 1.0, 1.5))
    nose_tip = sphere((0, -0.15, 1.572), 0.021, skin, scale=(1.1, 0.9, 0.8))
    head = join([skull, nose, nose_tip] + ears, "Head")
    set_origin(head, (0, 0, 1.47))
    parent(head, torso)

    # hair variants, children of head
    hs = sphere((0, 0.015, 1.65), 0.148, hair, scale=(0.96, 1.04, 0.86))
    bm = bmesh.new()
    bm.from_mesh(hs.data)
    # cut away the face-front lower part so hair sits like a cap
    del_v = [v for v in bm.verts if v.co.z < -0.02 or (v.co.y < -0.06 and v.co.z < 0.05)]
    bmesh.ops.delete(bm, geom=del_v, context="VERTS")
    bm.to_mesh(hs.data)
    bm.free()
    hs.name = "HairShort"
    parent(hs, head)

    hl_top = sphere((0, 0.02, 1.65), 0.152, hair, scale=(0.98, 1.06, 0.9))
    hl_back = sphere((0, 0.07, 1.48), 0.13, hair, scale=(1.05, 0.7, 1.5))
    hl = join([hl_top, hl_back], "HairLong")
    parent(hl, head)

    # eyes: one node per eye so each can widen in place
    eyes_root = empty("Eyes", (0, -0.118, 1.625))
    parent(eyes_root, head)
    lid = mat("Lid", (0.62, 0.42, 0.33), 0.6)
    for side, s in (("L", 1), ("R", -1)):
        ew = sphere((0.05 * s, -0.118, 1.625), 0.031, eyew, scale=(1, 0.55, 1.05))
        iris = sphere((0.05 * s, -0.1325, 1.625), 0.015, mat("Iris", (0.22, 0.14, 0.08), 0.3), scale=(1, 0.35, 1), seg=16, rings=8)
        pu = sphere((0.05 * s, -0.136, 1.625), 0.008, pupil, scale=(1, 0.4, 1), seg=12, rings=8)
        e = join([ew, iris, pu], f"Eye{side}")
        parent(e, eyes_root)

    lip = mat("Lip", (0.50, 0.20, 0.19), 0.45)
    tongue = mat("Tongue", (0.70, 0.25, 0.28), 0.4)
    MY, MZ = -0.119, 1.522  # where the mouth sits on the face

    def blob(x, z, sx, sz, material, y=MY, sy=0.007):
        return sphere((x, y, z), 1, material, scale=(sx, sy, sz), seg=20, rings=10)

    def lips(w, hgt, z=MZ, thick=0.0065):
        """A ring of lip around an open mouth, w x hgt (half sizes)."""
        bpy.ops.mesh.primitive_torus_add(major_radius=1, minor_radius=thick / max(w, hgt), major_segments=28, minor_segments=8,
                                         location=(0, MY - 0.002, z), rotation=(math.pi / 2, 0, 0))
        o = bpy.context.active_object
        o.scale = (w, hgt, 1.0)
        finish(o, lip)
        for v in o.data.vertices:  # the torus tube was squashed with the ring; keep it shallow and even front to back
            v.co.y = max(-0.006, min(0.006, v.co.y))
        return o

    def brows(z, tilt, w=0.052):
        return [box((0.05 * s, -0.127, z), (w, 0.012, 0.011), brow, rot=(0, tilt * s, 0)) for s in (1, -1)]

    # calm: closed lips, level brows
    face_calm = join([blob(0, MZ + 0.004, 0.027, 0.0055, lip), blob(0, MZ - 0.005, 0.022, 0.0065, lip),
                      blob(0, MZ, 0.026, 0.0016, mouth, y=MY - 0.004)] + brows(1.678, 0.0), "FaceCalm")
    parent(face_calm, head)

    # scream: jaw dropped, top teeth and tongue showing, brows pulled up in the middle
    face_scream = join([lips(0.027, 0.04, MZ - 0.008), blob(0, MZ - 0.008, 0.026, 0.039, mouth, y=MY + 0.001),
                        blob(0, MZ + 0.018, 0.017, 0.008, tooth, y=MY - 0.002), blob(0, MZ - 0.03, 0.014, 0.012, tongue, y=MY - 0.002)]
                       + brows(1.702, 0.45, 0.055), "FaceScream")
    parent(face_scream, head)

    # grin (the hysterical laugher): wide, all teeth, brows high
    face_grin = join([lips(0.043, 0.02, MZ), blob(0, MZ, 0.041, 0.018, mouth, y=MY + 0.001),
                      blob(0, MZ + 0.006, 0.035, 0.009, tooth, y=MY - 0.002), blob(0, MZ - 0.009, 0.03, 0.006, tooth, y=MY - 0.002)]
                     + brows(1.71, -0.12), "FaceGrin")
    parent(face_grin, head)

    # crying: small wailing mouth, tears streaming
    tear = mat("Tear", (0.5, 0.75, 1.0), 0.05, emit=(0.3, 0.5, 0.9), emit_strength=0.6)
    c_tears = [sphere((0.052 * s, -0.132, 1.565), 0.011, tear, scale=(0.8, 0.5, 3.0)) for s in (1, -1)]
    fc = join([lips(0.024, 0.016, MZ - 0.004), blob(0, MZ - 0.004, 0.022, 0.014, mouth, y=MY + 0.001),
               blob(0, MZ - 0.012, 0.012, 0.005, tongue, y=MY - 0.002)] + c_tears + brows(1.692, 0.55), "FaceCry")
    parent(fc, head)

    # angry (the macho one): gritted teeth, brows down
    fa = join([lips(0.036, 0.017, MZ), blob(0, MZ, 0.034, 0.015, tooth, y=MY + 0.001),
               blob(0, MZ, 0.033, 0.0015, mouth, y=MY - 0.004)] + brows(1.668, -0.5, 0.056), "FaceAngry")
    parent(fa, head)

    # accessories (toggled per person in game)
    black = mat("HatBlack", (0.03, 0.03, 0.03), 0.6)
    hatc = mat("HatColor", (0.6, 0.6, 0.6), 0.7)  # tinted in game
    yellow = mat("HardHat", (0.9, 0.7, 0.05), 0.4)
    frame = mat("GlassFrame", (0.05, 0.05, 0.05), 0.3)
    tie = mat("Tie", (0.55, 0.05, 0.05), 0.5)

    top = cyl((0, 0.01, 1.84), 0.11, 0.24, black)
    brim = cyl((0, 0.01, 1.73), 0.19, 0.015, black)
    parent(join([top, brim], "HatTop"), head)

    cap_dome = sphere((0, 0.01, 1.70), 0.15, hatc, scale=(1, 1.05, 0.62))
    visor = box((0, -0.16, 1.728), (0.2, 0.14, 0.012), hatc)
    for v in cap_dome.data.vertices:  # flat underside above the eyebrows
        v.co.z = max(v.co.z, 0.024)
    parent(join([cap_dome, visor], "HatCap"), head)

    hh = sphere((0, 0.0, 1.70), 0.165, yellow, scale=(1, 1.08, 0.8))
    hb = cyl((0, -0.02, 1.73), 0.2, 0.012, yellow, scale=(1, 1.15, 1))
    for v in hh.data.vertices:
        v.co.z = max(v.co.z, 0.026)
    parent(join([hh, hb], "HatHard"), head)

    lens = mat("Lens", (0.75, 0.88, 0.95), 0.05)
    lens.node_tree.nodes["Principled BSDF"].inputs["Alpha"].default_value = 0.22
    if hasattr(lens, "surface_render_method"):
        lens.surface_render_method = "BLENDED"
    else:
        lens.blend_method = "BLEND"
    GY = -0.158  # just clear of a wide-open eye
    rings = []
    for s in (1, -1):
        bpy.ops.mesh.primitive_torus_add(major_radius=0.041, minor_radius=0.0042, major_segments=28, minor_segments=8,
                                         location=(0.052 * s, GY, 1.622), rotation=(math.pi / 2, 0, 0))
        rings.append(finish(bpy.context.active_object, frame))
        rings.append(cyl((0.052 * s, GY, 1.622), 0.04, 0.002, lens, rot=(math.pi / 2, 0, 0), verts=28))
        rings.append(box((0.098 * s, -0.073, 1.632), (0.005, 0.17, 0.006), frame))  # temple, back to the ear
        rings.append(box((0.098 * s, 0.018, 1.622), (0.005, 0.012, 0.024), frame))  # hook behind the ear
    rings.append(box((0, GY, 1.63), (0.024, 0.005, 0.005), frame))  # bridge
    parent(join(rings, "Glasses"), head)

    parent(join([sphere((0, -0.06, 1.45), 0.11, hair, scale=(1.0, 0.7, 0.9))], "Beard"), head)
    parent(join([box((0, -0.138, 1.567), (0.075, 0.015, 0.016), hair)], "Mustache"), head)
    parent(join([sphere((0, 0.06, 1.77), 0.065, hair)], "HairBun"), head)
    parent(join([box((0, 0.01, 1.74), (0.025, 0.24, 0.12), hair)], "HairMohawk"), head)

    t1 = box((0, -0.108, 1.405), (0.04, 0.02, 0.045), tie)
    t2 = box((0, -0.136, 1.285), (0.05, 0.01, 0.2), tie, rot=(0.1, 0, 0))
    parent(join([t1, t2], "Tie"), body)

    export("human")


# ---------------------------------------------------------------- pin (bowler)
def build_pin():
    reset()
    white = mat("PinWhite", (0.88, 0.86, 0.80), 0.25)
    red = mat("PinRed", (0.55, 0.02, 0.03), 0.3)
    eye = mat("PinEye", (1.0, 0.1, 0.05), 0.2, emit=(1.0, 0.08, 0.02), emit_strength=8.0)
    dark = mat("PinMouth", (0.03, 0.0, 0.0), 0.8)
    tooth = mat("PinTooth", (0.85, 0.82, 0.70), 0.4)

    H = 3.2
    root = empty("PinBowler")
    body = lathe("PinBody", pin_profile(H), segs=48, material=white)
    body.data.materials.append(red)
    assign_band(body, 0.615 * H, 0.645 * H, 1)
    assign_band(body, 0.680 * H, 0.700 * H, 1)
    parent(body, root)

    # face on the head, looking down the lane (+Y)
    fz = 0.865 * H
    fr = 0.083 * H
    parts = []
    for s in (1, -1):
        socket = sphere((0.09 * s, fr * 0.80, fz + 0.04), 0.07, dark, scale=(1.0, 0.6, 0.8))
        e = sphere((0.09 * s, fr * 0.87, fz + 0.04), 0.038, eye)
        parts += [socket, e]
    m = sphere((0, fr * 0.84, fz - 0.12), 0.11, dark, scale=(1.2, 0.5, 0.45))
    parts.append(m)
    for i in range(7):
        x = -0.11 + i * 0.037
        tz = fz - 0.085 if i % 2 == 0 else fz - 0.16
        rot = (0, 0, 0) if i % 2 == 0 else (math.pi, 0, 0)
        t = cyl((x, fr * 0.93, tz), 0.018, 0.06, tooth, rot=rot, r2=0.0, verts=6)
        parts.append(t)
    face = join(parts, "PinFace")
    parent(face, body)

    # stubby arms, origin at the shoulder
    for side, sx in (("L", -1), ("R", 1)):
        sh = (0.155 * H * sx, 0, 0.40 * H)
        upper = cyl((sh[0] + 0.08 * sx, 0, sh[2] - 0.30), 0.10, 0.62, white, rot=(0, 0.25 * sx, 0), r2=0.08)
        hand = sphere((sh[0] + 0.16 * sx, 0, sh[2] - 0.66), 0.12, white, scale=(1, 1, 1.1))
        knob = sphere(sh, 0.13, white)
        arm = join([knob, upper, hand], f"PinArm{side}")
        set_origin(arm, sh)
        parent(arm, root)

    # spectator pin: a regulation-shaped pin with a faint face, no arms
    sp_root = empty("SpectatorPin", (4, 0, 0))
    sp = lathe("SpectatorBody", pin_profile(2.2), segs=24, material=white)
    sp.data.materials.append(red)
    assign_band(sp, 0.615 * 2.2, 0.645 * 2.2, 1)
    sp.location = (4, 0, 0)
    sp_eyes = []
    for s in (1, -1):
        sp_eyes.append(sphere((4 + 0.06 * s, 0.083 * 2.2 * 0.86, 0.87 * 2.2 + 0.03), 0.026, eye, seg=10, rings=6))
    sp_e = join(sp_eyes, "SpectatorEyes")
    parent(sp, sp_root)
    parent(sp_e, sp_root)

    export("pin")


# ---------------------------------------------------------------- balls
def tex_image(name, rgb, emit=None):
    Hh, W = rgb.shape[:2]
    img = bpy.data.images.new(name, W, Hh)
    rgba = np.concatenate([np.clip(rgb, 0, 1), np.ones((Hh, W, 1))], axis=2).astype(np.float32)
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


def img_mat(name, base_img, rough=0.2, emit_img=None, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    p = nt.nodes["Principled BSDF"]
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    t = nt.nodes.new("ShaderNodeTexImage"); t.image = base_img
    nt.links.new(t.outputs["Color"], p.inputs["Base Color"])
    if emit_img is not None:
        e = nt.nodes.new("ShaderNodeTexImage"); e.image = emit_img
        nt.links.new(e.outputs["Color"], p.inputs["Emission Color"])
        p.inputs["Emission Strength"].default_value = 1.0
    return m


def uvgrid(W=512, Hh=256):
    yy, xx = np.mgrid[0:Hh, 0:W].astype(np.float32)
    return xx / W, yy / Hh


def marble_rgb(seed, base, vein, W=512, Hh=256):
    u, v = uvgrid(W, Hh)
    rng = np.random.default_rng(seed)
    n = np.zeros_like(u)
    for octave in range(5):
        f = 2 ** octave
        ph = rng.uniform(0, 6.28, 4)
        n += (np.sin(u * 6.28 * f * 2 + ph[0] + np.sin(v * 6.28 * f + ph[1]) * 2)
              * np.cos(v * 6.28 * f * 1.5 + ph[2] + np.sin(u * 6.28 * f * 2 + ph[3]))) / f
    k = np.abs(np.sin(n * 3.0 + u * 12.0))[..., None] ** 3
    return np.array(base)[None, None] * (1 - k) + np.array(vein)[None, None] * k, k[..., 0]


def cracks(seed, W=512, Hh=256, npts=40):
    """Voronoi edge mask, 1 on the cracks."""
    u, v = uvgrid(W, Hh)
    rng = np.random.default_rng(seed)
    px, py = rng.uniform(0, 1, npts), rng.uniform(0, 1, npts)
    du = np.abs(u[..., None] - px); du = np.minimum(du, 1 - du) * 2
    dv = v[..., None] - py
    d = np.sqrt(du ** 2 + dv ** 2)
    d.sort(axis=-1)
    edge = d[..., 1] - d[..., 0]
    return np.clip(1 - edge / 0.012, 0, 1)


def new_ball(name, material, holes=True, seg=48):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=32, radius=0.5)
    b = bpy.context.active_object
    b.name = name; b.data.name = name
    b.data.materials.append(material)
    bpy.ops.object.shade_smooth()
    if holes:
        hole_mat = mat("BallHole", (0.01, 0.0, 0.0), 0.9)
        cut(b, [((-0.09, 0.30), 0.045), ((0.09, 0.30), 0.045), ((0.0, 0.08), 0.055)], hole_mat)
    return b


def cut(obj, holes, hole_mat):
    for ((x, z), r) in holes:
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=r, depth=0.6, location=(x, -0.42, z), rotation=(math.pi / 2, 0, 0))
        c = bpy.context.active_object
        c.data.materials.append(hole_mat)
        boolean(obj, c)


def boolean(obj, cutter):
    mod = obj.modifiers.new("cut", "BOOLEAN")
    mod.object = cutter
    mod.operation = "DIFFERENCE"
    mod.material_mode = "TRANSFER"
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter)


def build_ball():
    reset()
    # 1. Old Faithful: red marble
    rgb, _ = marble_rgb(7, [0.10, 0.0, 0.01], [0.55, 0.03, 0.04])
    new_ball("Ball_Marble", img_mat("Marble", tex_image("Marble", rgb), 0.15))

    # 2. Skull: bone with cracks, carved sockets and teeth
    u, v = uvgrid()
    cr = cracks(11)
    bone = np.array([0.86, 0.80, 0.66])[None, None] * (0.85 + 0.15 * np.sin(u * 40 + np.sin(v * 30) * 2)[..., None])
    bone = bone * (1 - 0.6 * cr[..., None])
    sk = new_ball("Ball_Skull", img_mat("Bone", tex_image("Bone", bone), 0.6), holes=False)
    socket = mat("Socket", (0.02, 0.0, 0.0), 1.0)
    for s in (1, -1):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.13, location=(0.15 * s, -0.47, 0.08))
        c = bpy.context.active_object; c.data.materials.append(socket); boolean(sk, c)
    bpy.ops.mesh.primitive_cone_add(vertices=3, radius1=0.06, depth=0.3, location=(0, -0.5, -0.08), rotation=(math.pi / 2, 0, 0))
    c = bpy.context.active_object; c.data.materials.append(socket); boolean(sk, c)
    for i in range(6):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(-0.125 + i * 0.05, -0.47, -0.25))
        c = bpy.context.active_object; c.scale = (0.012, 0.15, 0.07); c.data.materials.append(socket); boolean(sk, c)
    cut(sk, [((-0.08, 0.38), 0.04), ((0.08, 0.38), 0.04)], socket)  # holes on the crown
    sk.rotation_euler = (0, 0, 0)

    # 3. Eyeball: veined white, iris and pupil look down the lane (+Y)
    rng = np.random.default_rng(5)
    white = np.ones((256, 512, 3)) * np.array([0.93, 0.90, 0.86])
    yy, xx = np.mgrid[0:256, 0:512]
    for _ in range(26):  # random veins as wobbly lines
        x0, y0 = rng.uniform(0, 512), rng.uniform(0, 256)
        ang = rng.uniform(0, 6.28)
        for t in range(120):
            ang += rng.normal(0, 0.25)
            x0 = (x0 + np.cos(ang) * 2) % 512; y0 = np.clip(y0 + np.sin(ang) * 2, 0, 255)
            w = 1.6 * (1 - t / 120) + 0.4
            m = (xx - x0) ** 2 + (yy - y0) ** 2 < w * w
            white[m] = [0.6, 0.05, 0.05]
    eye_white = img_mat("EyeballWhite", tex_image("EyeballWhite", white), 0.08)
    eb = new_ball("Ball_Eye", eye_white, holes=False)
    iris = mat("Iris", (0.15, 0.55, 0.25), 0.1, emit=(0.05, 0.3, 0.1), emit_strength=1.5)
    pup = mat("EyePupil", (0.0, 0.0, 0.0), 0.05)
    ir = cyl((0, 0.455, 0), 0.24, 0.1, iris, rot=(math.pi / 2, 0, 0), verts=40, scale=(1, 1, 1))
    ir.scale = (1, 1, 1)
    pu = cyl((0, 0.5, 0), 0.11, 0.04, pup, rot=(math.pi / 2, 0, 0), verts=32)
    eye = join([eb, ir, pu], "Ball_Eye")

    # 4. Black Hole: black with violet emissive swirl
    u, v = uvgrid()
    sw = np.abs(np.sin(u * 6.28 * 3 + np.sin(v * 9) * 3 + v * 14)) ** 18
    base = np.zeros((256, 512, 3)) + 0.015
    emit = sw[..., None] * np.array([0.6, 0.1, 1.0])[None, None]
    new_ball("Ball_Void", img_mat("Void", tex_image("VoidBase", base + emit * 0.3), 0.1, tex_image("VoidEmit", emit)))

    # 5. Bloodmoon: cracked rock, glowing lava in the cracks
    cr = cracks(23, npts=55)
    rock = np.array([0.08, 0.05, 0.05])[None, None] * (0.7 + 0.3 * np.random.default_rng(2).random((256, 512, 1)))
    glow = cr[..., None] * np.array([1.0, 0.25, 0.02])[None, None]
    new_ball("Ball_Lava", img_mat("Lava", tex_image("LavaBase", rock + glow * 0.5), 0.7, tex_image("LavaEmit", glow * 2)))

    # 6. Jack: ribbed pumpkin with a carved, glowing face (no finger holes)
    orange = mat("Pumpkin", (0.85, 0.32, 0.02), 0.5)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=32, radius=0.5)
    pk = bpy.context.active_object
    for vv in pk.data.vertices:
        p = vv.co
        a = math.atan2(p.y, p.x)
        r = 1 - 0.05 * (0.5 + 0.5 * math.cos(a * 10)) ** 2
        p.x *= r; p.y *= r; p.z *= 0.88
    pk.data.materials.append(orange)
    bpy.ops.object.shade_smooth()
    glowm = mat("PumpkinGlow", (1.0, 0.7, 0.1), 0.5, emit=(1.0, 0.55, 0.05), emit_strength=6)
    face = []
    for s in (1, -1):
        bpy.ops.mesh.primitive_cone_add(vertices=3, radius1=0.09, depth=0.05, location=(0.16 * s, -0.43, 0.1), rotation=(math.pi / 2, 0, 0))
        face.append(finish(bpy.context.active_object, glowm, smooth=False))
    for i in range(5):
        z = -0.15 if i % 2 == 0 else -0.11
        face.append(box((-0.16 + i * 0.08, -0.44, z), (0.07, 0.05, 0.06), glowm))
    stem = cyl((0, 0, 0.47), 0.05, 0.16, mat("Stem", (0.2, 0.15, 0.05), 0.8), r2=0.03, verts=8)
    join([pk] + face + [stem], "Ball_Pumpkin")

    # all balls share the origin; the game clones and places them
    export("ball")


# ---------------------------------------------------------------- alley
LANE_HALF = 2.4
GUTTER_W = 1.1
LANE_END = 59.5   # Blender +Y where the deck ends and the pit begins
APPROACH = -14.0


def wood_image():
    """Maple lane boards: 39 boards across, grain along the board."""
    W, Hh = 390, 1024
    rng = np.random.default_rng(3)
    yy, xx = np.mgrid[0:Hh, 0:W].astype(np.float32)
    board = (xx // 10).astype(int)
    tone = rng.uniform(0.82, 1.08, 39)[board]
    grain = 0.5 + 0.5 * np.sin(yy / Hh * 6.28 * rng.uniform(6, 14, 39)[board] + xx * 0.9 + np.sin(yy * 0.05 + board) * 1.3)
    seam = ((xx % 10) < 0.8).astype(np.float32)
    base = np.array([0.62, 0.42, 0.24])
    col = base[None, None] * (tone * (0.86 + 0.14 * grain))[..., None]
    col = col * (1 - 0.55 * seam[..., None])
    # a few dark stains, for the horror
    for _ in range(6):
        cx, cy, r = rng.uniform(0, W), rng.uniform(0, Hh), rng.uniform(14, 40)
        d = np.sqrt((xx - cx) ** 2 + ((yy - cy) * 0.6) ** 2)
        col *= (1 - 0.35 * np.clip(1 - d / r, 0, 1))[..., None]
    img = bpy.data.images.new("LaneWood", W, Hh)
    rgba = np.concatenate([np.clip(col, 0, 1), np.ones((Hh, W, 1))], axis=2).astype(np.float32)
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


def textured_mat(name, img, rough=0.35):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    p = nt.nodes["Principled BSDF"]
    p.inputs["Roughness"].default_value = rough
    t = nt.nodes.new("ShaderNodeTexImage")
    t.image = img
    nt.links.new(t.outputs["Color"], p.inputs["Base Color"])
    return m


def lane_mesh(name, x0, x1, y0, y1, z, material, v_repeat_m=8.0):
    verts = [(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)]
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new()
    vs = (y1 - y0) / v_repeat_m
    for li, (u, v) in zip(range(4), [(0, 0), (1, 0), (1, vs), (0, vs)]):
        uv.data[li].uv = (u, v)
    me.materials.append(material)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def build_alley():
    reset()
    wood = textured_mat("LaneWood", wood_image())
    approach = mat("Approach", (0.40, 0.26, 0.15), 0.6)
    gutter = mat("Gutter", (0.10, 0.10, 0.11), 0.3, metal=0.7)
    wall = mat("Wall", (0.06, 0.05, 0.06), 0.9)
    trim = mat("Trim", (0.35, 0.03, 0.04), 0.5)
    black = mat("Pit", (0.0, 0.0, 0.0), 1.0)
    foul = mat("FoulLine", (0.5, 0.0, 0.02), 0.5, emit=(0.6, 0.0, 0.02), emit_strength=1.5)
    arrow = mat("Arrow", (0.15, 0.02, 0.02), 0.5)
    hood = mat("Hood", (0.08, 0.04, 0.05), 0.7)
    hood_glow = mat("HoodGlow", (0.8, 0.05, 0.03), 0.5, emit=(1.0, 0.05, 0.02), emit_strength=3.0)
    seat = mat("Seat", (0.10, 0.06, 0.06), 0.8)
    metal = mat("Metal", (0.25, 0.24, 0.22), 0.4, metal=0.8)
    floor = mat("Floor", (0.04, 0.035, 0.04), 0.9)

    lane_mesh("Lane", -LANE_HALF, LANE_HALF, 0, LANE_END, 0, wood)
    box((0, APPROACH / 2, -0.01), (LANE_HALF * 2 + 2 * GUTTER_W, -APPROACH, 0.02), approach).name = "Approach"
    box((0, 0.04, 0.002), (LANE_HALF * 2, 0.08, 0.01), foul).name = "FoulLine"

    # target arrows and dots, like a real lane (scaled)
    arrows = []
    for i in range(7):
        x = -LANE_HALF + (i + 1) * (2 * LANE_HALF / 8)
        yy = 20 + abs(i - 3) * 1.4
        bpy.ops.mesh.primitive_cone_add(vertices=3, radius1=0.18, depth=0.004, location=(x, yy, 0.002), rotation=(0, 0, math.pi / 2))
        a = bpy.context.active_object
        a.scale = (1, 2.2, 1)
        arrows.append(finish(a, arrow, smooth=False))
        arrows.append(cyl((x, 9, 0.002), 0.06, 0.004, arrow, verts=10))
    join(arrows, "Arrows")

    # gutters: half-pipe channels along each side
    for s in (1, -1):
        cx = s * (LANE_HALF + GUTTER_W / 2)
        bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=GUTTER_W / 2, depth=LANE_END + 1.0,
                                            location=(cx, LANE_END / 2 + 0.5, 0.0), rotation=(math.pi / 2, 0, 0))
        g = bpy.context.active_object
        finish(g, gutter, smooth=True)
        # keep the lower half only
        bpy.ops.object.transform_apply(location=True)
        bm = bmesh.new()
        bm.from_mesh(g.data)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z > 0.001], context="VERTS")
        bm.to_mesh(g.data)
        bm.free()
        g.data.update()
        g.name = f"Gutter{'L' if s < 0 else 'R'}"
        # capping strip / ball return divider
        box((s * (LANE_HALF + GUTTER_W + 0.25), LANE_END / 2 - 3, 0.25), (0.5, LANE_END + 22, 0.5), trim)
        # side walls of the room
        box((s * 9.5, 22, 4), (0.4, 80, 8), wall)
        # kickback plates near the pins
        # (inner face sits 3 cm proud of the capping strip so the two never share a surface)
        box((s * (LANE_HALF + GUTTER_W + 0.07), LANE_END - 2, 1.2), (0.2, 7, 2.4), metal)

    # pit and back wall
    PW = LANE_HALF * 2 + 2 * GUTTER_W + 0.4
    box((0, LANE_END + 2.2, -2.25), (PW, 4.4, 1.5), black).name = "Pit"
    box((0, LANE_END + 0.05, -0.8), (PW, 0.1, 1.5), black).name = "PitLip"
    for s in (1, -1):
        box((s * (PW / 2 + 2.9), LANE_END + 2.5, -0.05), (5.8, 5.0, 0.05), floor)
    box((0, LANE_END + 4.6, 2.5), (LANE_HALF * 2 + 2 * GUTTER_W + 1.0, 0.4, 7), black).name = "PitCurtain"

    # pinsetter hood (masking unit) above the pins, with a glowing slit
    box((0, LANE_END - 1.5, 4.6), (LANE_HALF * 2 + 2 * GUTTER_W + 1.0, 3.8, 2.2), hood).name = "Hood"
    box((0, LANE_END - 3.42, 4.2), (LANE_HALF * 2 * 0.9, 0.05, 0.12), hood_glow).name = "HoodGlow"
    # two eye-shaped lamps painted on the hood
    for s in (1, -1):
        sphere((s * 1.2, LANE_END - 3.43, 4.95), 0.25, hood_glow, scale=(1.6, 0.1, 0.6)).name = f"HoodEye{s}"

    # sweep bar (animated in game): origin at its centre
    sb = box((0, 0, 0), (LANE_HALF * 2 + 0.2, 0.15, 0.6), metal)
    sb.name = "SweepBar"
    sb.location = (0, LANE_END - 6.0, 3.5)

    # floor beyond the lane area and ceiling beams
    # room floor only outside the lane + gutters, so it never slices through the gutter channels
    for s2 in (1, -1):
        box((s2 * (LANE_HALF + GUTTER_W + 0.5 + 2.5), (LANE_END - 18) / 2, -0.05), (5.0, LANE_END + 18, 0.05), floor).name = "Floor"
        box((s2 * (LANE_HALF + GUTTER_W + 0.25 + 3.25), (LANE_END - 18) / 2, -0.05), (6.5, LANE_END + 18, 0.05), floor)

    # ball return rack behind the bowler (Blender y = -12 -> game z = +12)
    box((0, -12, 0.45), (7.6, 1.1, 0.9), metal).name = "RackBase"
    for dy in (-0.32, 0.32):
        cyl((0, -12 + dy, 0.95), 0.05, 7.6, trim, rot=(0, math.pi / 2, 0), verts=10)
    box((0, -12.7, 1.6), (7.6, 0.2, 2.2), hood).name = "RackHood"
    for i in range(9):
        box((0, -10 + i * 9, 7.8), (19, 0.5, 0.5), wall)

    # bleachers on both sides for the spectator pins
    for s in (1, -1):
        for row in range(3):
            x = s * (5.0 + row * 1.4)
            box((x, 22, 0.25 + row * 0.6), (1.2, 70, 0.5 + row * 1.2), seat)

    export("alley")


if __name__ == "__main__":
    which = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else ["human", "pin", "ball", "alley"]
    for w in which:
        globals()[f"build_{w}"]()
