import bpy, sys, os, math
from mathutils import Vector
out, cam_loc, target, lens = sys.argv[sys.argv.index("--")+1], None, None, 50
args = sys.argv[sys.argv.index("--")+2:]
cam_loc = Vector(map(float, args[0].split(","))); target = Vector(map(float, args[1].split(",")))
sc = bpy.context.scene
sc.render.engine = "BLENDER_WORKBENCH"
sc.display.shading.light = "STUDIO"; sc.display.shading.color_type = "MATERIAL"
sc.render.resolution_x, sc.render.resolution_y = 800, 600
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam")); sc.collection.objects.link(cam)
cam.location = cam_loc; cam.rotation_euler = (target - cam_loc).to_track_quat("-Z","Y").to_euler()
sc.camera = cam; sc.render.filepath = out
bpy.ops.render.render(write_still=True)
