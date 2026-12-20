"""Create procedural chess placeholders in Blender. Run inside Blender, not plain Python."""
import math
from pathlib import Path
import bpy

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'models' / 'generated'
OUT.mkdir(parents=True, exist_ok=True)
PROFILES = {
    'pawn': [(0.25,0),(0.30,0.07),(0.23,0.16),(0.13,0.38),(0.17,0.43)],
    'rook': [(0.32,0),(0.36,0.08),(0.25,0.18),(0.22,0.48),(0.32,0.53),(0.32,0.65)],
    'knight': [(0.30,0),(0.34,0.08),(0.23,0.17),(0.19,0.43),(0.22,0.56)],
    'bishop': [(0.31,0),(0.34,0.08),(0.24,0.18),(0.12,0.50),(0.20,0.54),(0.20,0.59)],
    'queen': [(0.34,0),(0.38,0.08),(0.26,0.18),(0.13,0.66),(0.26,0.73),(0.29,0.83)],
    'king': [(0.34,0),(0.38,0.08),(0.27,0.18),(0.15,0.69),(0.24,0.76),(0.24,0.83)],
}

def material(name, rgba, metal):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    p = mat.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = rgba
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = 0.34
    return mat

def lathe(name, profile):
    n = 32
    verts = [(r*math.cos(2*math.pi*i/n), r*math.sin(2*math.pi*i/n), z) for r,z in profile for i in range(n)]
    faces = [tuple(reversed(range(n)))]
    for k in range(len(profile)-1):
        for i in range(n):
            j=(i+1)%n
            faces.append((k*n+i,k*n+j,(k+1)*n+j,(k+1)*n+i))
    faces.append(tuple(range((len(profile)-1)*n,len(profile)*n)))
    mesh=bpy.data.meshes.new(name);mesh.from_pydata(verts,[],faces);mesh.update()
    obj=bpy.data.objects.new(name,mesh);bpy.context.collection.objects.link(obj)
    for face in mesh.polygons:
        face.use_smooth=len(face.vertices)==4
    return obj

def sphere(radius, location, scale=(1,1,1)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24,ring_count=12,radius=radius,location=location)
    obj=bpy.context.object;obj.scale=scale
    for poly in obj.data.polygons:poly.use_smooth=True
    return obj

def cube(size, location, rotation=(0,0,0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=location,rotation=rotation)
    obj=bpy.context.object;obj.scale=size
    return obj

def create(kind, color, mat):
    body=lathe(f'{color}_{kind}',PROFILES[kind]);parts=[body]
    if kind=='pawn':parts.append(sphere(.19,(0,0,.56)))
    if kind=='rook':
        for i in range(6):
            a=i*math.pi/3;parts.append(cube((.16,.16,.16),(.25*math.cos(a),.25*math.sin(a),.70),(0,0,a)))
    if kind=='knight':
        parts.append(cube((.27,.26,.49),(0,.035,.65),(-.20,0,0)))
        parts.append(cube((.28,.43,.23),(0,-.10,.86),(.24,0,0)))
        for x in [-.09,.09]:
            bpy.ops.mesh.primitive_cone_add(vertices=4,radius1=.07,depth=.22,location=(x,.04,1.02));parts.append(bpy.context.object)
    if kind=='bishop':parts.extend([sphere(.20,(0,0,.74),(1,1,1.35)),sphere(.063,(0,0,1.00))])
    if kind=='queen':
        for i in range(8):
            a=i*math.pi/4;parts.append(sphere(.065,(.235*math.cos(a),.235*math.sin(a),.89)))
        parts.append(sphere(.11,(0,0,.91)))
    if kind=='king':parts.extend([cube((.11,.12,.32),(0,0,.99)),cube((.31,.12,.10),(0,0,1.04))])
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:p.data.materials.append(mat);p.select_set(True)
    bpy.context.view_layer.objects.active=body;bpy.ops.object.join()
    bpy.ops.export_scene.gltf(filepath=str(OUT / f'{color}_{kind}.glb'), export_format='GLB', use_selection=True)
    return body

# Guard against accidentally clearing an open interactive project.
if not bpy.app.background:
    raise RuntimeError('Run this generator in a separate background Blender session.')
bpy.ops.wm.read_factory_settings(use_empty=True)
mats={'white':material('Warm ivory',(.82,.65,.38,1),.17),'black':material('Graphite',(.035,.045,.05,1),.30)}
for row,(color,mat) in enumerate(mats.items()):
    for col,kind in enumerate(PROFILES):
        obj=create(kind,color,mat);obj.location=(col*1.2,row*1.4,0)
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'starter.blend'))
print(f'Generated starter assets in {OUT}')
