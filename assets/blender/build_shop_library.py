"""Make an editable Blender library with one showroom scene per shop pack.
Run after generate_shop.py. GLBs are the same models used by gameplay.
"""
import bpy,json,math
from pathlib import Path
from mathutils import Vector
ROOT=Path(__file__).resolve().parents[2]
CAT=json.loads((ROOT/'assets/blender/shop_catalog.json').read_text(encoding='utf8'))
SOURCE=ROOT/'apps/web/public/models/shop'
DEST=ROOT/'assets/models/generated/royal-shop.blend'
DEST.parent.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)

def color(h):
    values=[int(h[i:i+2],16)/255 for i in (1,3,5)]
    return tuple(c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4 for c in values)
def mat(name,h):
    m=bpy.data.materials.new(name);m.use_nodes=True;m.diffuse_color=(*color(h),1)
    m.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value=m.diffuse_color
    return m
def box(name,loc,size,m):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc)
    o=bpy.context.object;o.name=name;o.scale=size;o.data.materials.append(m);return o

first=bpy.context.scene
for i,p in enumerate(CAT):
    scene=first if i==0 else bpy.data.scenes.new(p['name'])
    scene.name=p['name']
    bpy.context.window.scene=scene
    bpy.ops.import_scene.gltf(filepath=str(SOURCE/(p['id']+'.glb')))
    selected=list(bpy.context.selected_objects)
    roots={o.name.split('.')[0]:o for o in selected if o.parent is None}
    keys=[s+k for s in 'wb' for k in 'prnbqk']
    if not all(k in roots for k in keys) or 'board-decor' not in roots:
        raise RuntimeError('Incomplete library pack '+p['id'])
    # Repeated opening pieces share editable mesh data with their masters.
    use={k:0 for k in keys}
    def placed(key,x,y):
        master=roots[key]
        if use[key]==0:
            o=master
        else:
            o=master.copy();scene.collection.objects.link(o)
            for child in master.children:
                dup=child.copy();scene.collection.objects.link(dup);dup.parent=o
        use[key]+=1;o.location=(x,y,.1)
        o.rotation_euler.z=math.pi if key[0]=='b' else 0
    for side,rank,pawns in [('w',-3.5,-2.5),('b',3.5,2.5)]:
        for f,k in enumerate('rnbqkbnr'):placed(side+k,f-3.5,rank)
        for f in range(8):placed(side+'p',f-3.5,pawns)
    light,dark,frame=[mat(p['id']+' '+k,p[k]) for k in ('light','dark','frame')]
    box('Showroom base',(0,0,-.19),(8.72,8.72,.32),dark)
    box('Showroom lower lip',(0,0,-.33),(8.82,8.82,.065),frame)
    box('Showroom upper lip',(0,0,-.015),(8.60,8.60,.064),frame)
    for r in range(8):
        for f in range(8):box('square_'+chr(97+f)+str(r+1),(f-3.5,r-3.5,.055),(.992,.992,.09),dark if (r+f)%2==0 else light)
    bpy.ops.object.camera_add(location=(10,-13,12));cam=bpy.context.object
    cam.rotation_euler=(Vector((0,0,.2))-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.type='ORTHO';cam.data.ortho_scale=14
    scene.camera=cam;scene.render.engine='BLENDER_WORKBENCH'
    scene.display.shading.light='STUDIO';scene.display.shading.color_type='MATERIAL';scene.display.shading.show_cavity=True
    scene.render.resolution_x=1280;scene.render.resolution_y=960
    scene.view_settings.view_transform='Standard'
    bpy.ops.object.select_all(action='DESELECT')
    print('SHOP_LIBRARY_SCENE',scene.name,flush=True)
bpy.context.window.scene=first
# Open the file in material-color solid view for easy editing.
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type=='VIEW_3D':
            space=area.spaces.active;space.shading.color_type='MATERIAL'
            space.region_3d.view_distance=15
            space.region_3d.view_location=(0,0,.2)
            space.region_3d.view_rotation=first.camera.rotation_euler.to_quaternion()
bpy.ops.wm.save_as_mainfile(filepath=str(DEST),compress=True)
print('SHOP_LIBRARY_SAVED',str(DEST),len(bpy.data.scenes),DEST.stat().st_size,flush=True)
