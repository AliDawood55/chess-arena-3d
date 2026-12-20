"""Royal Arena: editable Blender scene and original game-ready glTF assets.
Run from a NEW background process:
blender -b --python-exit-code 1 --python assets/blender/generate_royal_arena.py
"""
from pathlib import Path
import math
import json
import bpy
from mathutils import Vector

if not bpy.app.background:
    raise RuntimeError("Use a separate background Blender session.")
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "apps" / "web" / "public" / "models" / "royal"
SOURCE = ROOT / "assets" / "models" / "generated"
OUT.mkdir(parents=True, exist_ok=True)
SOURCE.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1.0

def material(name, color, metal=0.0, rough=0.35, emission=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.diffuse_color = (*color, 1)
    p = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    if emission:
        p.inputs['Emission Color'].default_value = (*color, 1)
        p.inputs['Emission Strength'].default_value = emission
    return m

gold = material('Royal | antique gold', (.93,.52,.16), .76, .23)
ivory = material('Light | champagne porcelain', (.94,.85,.70), .19, .25)
obsidian = material('Dark | polished gunmetal', (.029,.026,.036), .34, .27)
black = material('Royal | black stone', (.025,.032,.045), .12, .28)
pale = material('Royal | pale marble', (.61,.48,.29), .12, .34)
velvet = material('Royal | oxblood velvet', (.33,.012,.025), .02, .72)
gem = material('Royal | garnet', (.35,.009,.032), .35, .22)
glow = material('Royal | amber flame', (1,.19,.015), .0, .4, 3.0)
eye = material('Royal | onyx details', (.008,.01,.014), .2, .28)

# Baked image colors: portable in GLB, not Blender-only procedural shader nodes.
def marble(mat, name, base, vein, phase):
    n=384
    image=bpy.data.images.new(name,width=n,height=n,alpha=False)
    rgba=[]
    for j in range(n):
        y=j/(n-1)
        for i in range(n):
            x=i/(n-1)
            wave=math.sin(15*(x+y*.69)+2.5*math.sin(y*12+phase)+.8*math.sin(x*29+y*18))
            seam=math.exp(-abs(wave)*27)*.70
            fine=math.exp(-abs(math.sin(31*x-14*y+1.2*math.sin(15*y)))*40)*.16
            cloud=.96+.035*math.sin(x*8+y*13)+.017*math.sin(x*61+y*43)
            k=min(.83,seam+fine)
            rgba.extend([max(0,min(1,(a*cloud)*(1-k)+b*k)) for a,b in zip(base,vein)]+[1])
    image.pixels.foreach_set(rgba)
    image.update()
    image.pack()
    nodes=mat.node_tree.nodes
    tex=nodes.new('ShaderNodeTexImage');tex.image=image
    mat.node_tree.links.new(tex.outputs['Color'],next(n for n in nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'])

marble(black,'Obsidian marble',(.18,.155,.16),(.54,.41,.29),.1)
marble(pale,'Champagne marble',(.88,.75,.58),(.61,.39,.22),1.7)

alabaster=material('Hall | pearl limestone',(.82,.73,.62),.06,.37)
marble(alabaster,'Ivory breccia',(.86,.795,.745),(.63,.46,.33),2.6)
hearth=material('Hall | candle core',(1,.61,.15),0,.2,5)

def collection(name):
    c=bpy.data.collections.new(name);scene.collection.children.link(c);return c

library=collection('01 | Royal piece masters')
board_col=collection('02 | Board and 64 squares')
hall_col=collection('03 | Throne hall')
army=collection('04 | Starting position')
lights=collection('05 | Studio lights and camera')
active=library

def assign(obj, name, mat):
    obj.name=name
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    active.objects.link(obj)
    if mat: obj.data.materials.append(mat)
    return obj

def smooth(obj):
    for p in obj.data.polygons:p.use_smooth=True
    return obj

def bevel(obj, width, segments=3):
    bpy.context.view_layer.objects.active=obj
    obj.select_set(True)
    mod=obj.modifiers.new('Crafted bevel','BEVEL');mod.width=width;mod.segments=segments
    mod.limit_method='ANGLE'
    bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.select_set(False)
    return obj

def box(name, dims, loc, mat, edge=.015, rotation=(0,0,0)):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc,rotation=rotation)
    o=bpy.context.object;o.dimensions=dims
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    assign(o,name,mat)
    return bevel(o,edge) if edge else o

def sphere(name, loc, scale, mat, segments=24):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments,ring_count=12,radius=1,location=loc)
    o=bpy.context.object;o.scale=scale
    return smooth(assign(o,name,mat))

def cylinder(name,r,depth,loc,mat,verts=48):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts,radius=r,depth=depth,location=loc)
    o=assign(bpy.context.object,name,mat)
    for p in o.data.polygons:p.use_smooth=len(p.vertices)==4
    return bevel(o,min(.018,depth*.18))

def ring(name,r,t,z,mat,xy=(0,0)):
    bpy.ops.mesh.primitive_torus_add(major_segments=48,minor_segments=8,location=(*xy,z),major_radius=r,minor_radius=t)
    return smooth(assign(bpy.context.object,name,mat))

def mesh(name,verts,faces,mat):
    data=bpy.data.meshes.new(name);data.from_pydata(verts,[],faces);data.update()
    o=bpy.data.objects.new(name,data);active.objects.link(o);data.materials.append(mat)
    return o

def sweep(name,sections,mat,n=40):
    # Each section: (height, centerX, centerY, radiusX, radiusY).
    verts=[(cx+rx*math.cos(2*math.pi*i/n),cy+ry*math.sin(2*math.pi*i/n),z)
           for z,cx,cy,rx,ry in sections for i in range(n)]
    faces=[tuple(reversed(range(n)))]
    for k in range(len(sections)-1):
        for i in range(n):
            j=(i+1)%n
            faces.append((k*n+i,k*n+j,(k+1)*n+j,(k+1)*n+i))
    faces.append(tuple(range((len(sections)-1)*n,len(sections)*n)))
    o=mesh(name,verts,faces,mat)
    for p in o.data.polygons:p.use_smooth=len(p.vertices)==4
    return o

def lathe(name,profile,mat):
    return sweep(name,[(z,0,0,r,r) for r,z in profile],mat,48)

def tube(name,coords,r,mat):
    c=bpy.data.curves.new(name,'CURVE');c.dimensions='3D';c.resolution_u=8
    c.bevel_depth=r;c.bevel_resolution=2
    s=c.splines.new('POLY');s.points.add(len(coords)-1)
    for p,v in zip(s.points,coords):p.co=(*v,1)
    o=bpy.data.objects.new(name,c);active.objects.link(o);c.materials.append(mat)
    bpy.ops.object.select_all(action='DESELECT');o.select_set(True);bpy.context.view_layer.objects.active=o
    bpy.ops.object.convert(target='MESH')
    return bpy.context.object

def join_parts(name,parts):
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:o.select_set(True)
    bpy.context.view_layer.objects.active=parts[0]
    bpy.ops.object.join()
    o=bpy.context.object;o.name=name
    scene.cursor.location=(0,0,0);bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
    return o

def export(name,objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:o.select_set(True)
    bpy.context.view_layer.objects.active=objects[0]
    target=OUT / (name+'.glb')
    bpy.ops.export_scene.gltf(filepath=str(target),export_format='GLB',use_selection=True,export_yup=True)
    if not target.is_file() or target.stat().st_size<1000:raise RuntimeError('Missing export '+name)
    print('ROYAL_EXPORT',name,target.stat().st_size,flush=True)

def piece(kind,side):
    body=ivory if side=='w' else obsidian
    r={'p':.29,'r':.32,'n':.32,'b':.32,'q':.35,'k':.36}[kind]
    h={'p':.43,'r':.65,'n':.47,'b':.64,'q':.76,'k':.82}[kind]
    profile=[(.86*r,0),(r,.025),(r,.055),(.94*r,.085),(.85*r,.11),(.89*r,.15),(.85*r,.19),
             (.64*r,.23),(.46*r,.28),(.41*r,h*.84 if h*.84>.28 else .32),(.55*r,h-.04),(.73*r,h-.015),(.73*r,h+.012)]
    parts=[lathe('Turned body',profile,body)]
    for rr,zz,t in [(r*.93,.045,.021),(r*.84,.117,.012),(r*.81,.183,.013),(r*.69,h-.012,.014)]:
        parts.append(ring('Gold collar',rr,t,zz,gold))
    # A repeated engraved diamond motif in shallow relief.
    for i in range(8):
        a=2*math.pi*i/8
        coords=[((r*.865)*math.cos(a+d),(r*.865)*math.sin(a+d),z) for d,z in [(0,.148),(.12,.165),(0,.181),(-.12,.165),(0,.148)]]
        parts.append(tube('Base ornament',coords,.006,gold))
    if kind=='p':
        parts.append(sphere('Pawn orb',(0,0,.59),(.185,.185,.18),body))
    elif kind=='r':
        parts.append(cylinder('Battlement',.29,.105,(0,0,.715),body))
        parts.append(ring('Battlement rim',.27,.014,.752,gold))
        for i in range(6):
            a=i*math.pi/3
            parts.append(box('Crenel',(.15,.14,.105),(.225*math.cos(a),.225*math.sin(a),.79),gold,.012,(0,0,a)))
    elif kind=='n':
        # Sculpted horse bust: curved neck and muzzle, with eyes and segmented mane.
        parts.append(sweep('Horse neck',[(.42,0,.025,.18,.19),(.51,0,.07,.205,.20),(.65,0,.11,.17,.18),(.78,0,.085,.145,.15),(.91,0,.015,.16,.155),(.99,0,-.025,.13,.13)],body))
        parts.append(sphere('Horse forehead',(0,-.08,.88),(.15,.19,.17),body))
        muzzle=sphere('Horse muzzle',(0,-.235,.79),(.12,.16,.105),body);muzzle.rotation_euler.x=-.35;parts.append(muzzle)
        for sign in [-1,1]:
            ear=sphere('Ear',(sign*.085,-.015,1.045),(.043,.058,.115),body,16);ear.rotation_euler.y=sign*.15;parts.append(ear)
            parts.append(sphere('Eye',(sign*.139,-.12,.93),(.018,.027,.025),eye,16))
            parts.append(sphere('Nostril',(sign*.085,-.34,.81),(.017,.019,.014),eye,12))
        for i in range(7):
            z=.54+i*.069;y=.25-.009*i
            mane=sphere('Gold mane',(0,y,z),(.095,.065,.062),gold,16);mane.rotation_euler.x=.35;parts.append(mane)
    elif kind=='b':
        parts.append(lathe('Mitre',[(.10,.65),(.19,.70),(.205,.78),(.17,.87),(.09,.98),(.026,1.045)],body))
        parts.append(sphere('Mitre finial',(0,0,1.065),(.05,.05,.05),gold,16))
        for sign in [-1,1]:
            parts.append(tube('Mitre gold seam',[(0,sign*.204,.77),(.018,sign*.181,.84),(.045,sign*.11,.94),(.03,sign*.047,1.02)],.009,gold))
    elif kind=='q':
        parts.append(lathe('Crown cup',[(.18,.76),(.26,.82),(.275,.88),(.23,.91),(.16,.91),(.12,.84)],body))
        parts.append(ring('Crown band',.244,.018,.85,gold))
        for i in range(8):
            a=i*math.pi/4
            x,y=.23*math.cos(a),.23*math.sin(a)
            tip=sphere('Crown point',(x,y,.963),(.045,.045,.102),gold,16);tip.rotation_euler=(.22*math.sin(a),-.22*math.cos(a),0);parts.append(tip)
            parts.append(sphere('Crown pearl',(x,y,1.05),(.033,.033,.033),gold,12))
        parts.append(sphere('Queen garnet',(0,0,.97),(.083,.083,.10),gem,20))
    else:
        parts.append(lathe('Royal crown',[(.17,.82),(.24,.86),(.235,.96),(.17,1.035),(.09,1.06)],body))
        parts.append(ring('Royal crown band',.22,.019,.89,gold))
        parts.append(box('King cross upright',(.083,.085,.255),(0,0,1.18),gold,.012))
        parts.append(box('King cross arms',(.25,.085,.075),(0,0,1.21),gold,.012))
    if kind in 'kq':
        for i in range(8):
            a=i*math.pi/4
            parts.append(sphere('Crown ruby',(.238*math.cos(a),.238*math.sin(a),h+.09),(.03,.03,.035),gem,12))
    master=join_parts(side+kind,parts)
    if kind=='n':
        # White faces increasing ranks. Bake this into the shared geometry.
        from mathutils import Matrix
        master.data.transform(Matrix.Rotation(math.pi,4,'Z'))
    return master

masters={}
for side in 'wb':
    for kind in 'prnbqk':
        obj=piece(kind,side);masters[side+kind]=obj;export(side+kind,[obj])

active=board_col
board=[]
def keep(o):board.append(o);return o
keep(box('Board | obsidian plinth',(8.72,8.72,.32),(0,0,-.19),black,.10))
keep(box('Board | lower gilt lip',(8.82,8.82,.065),(0,0,-.33),gold,.03))
keep(box('Board | top gilt lip',(8.60,8.60,.064),(0,0,-.015),gold,.025))
keep(box('Board | inset stone',(8.15,8.15,.055),(0,0,.012),black,.02))
for f,file in enumerate('abcdefgh'):
    for rank in range(1,9):
        keep(box('square_'+file+str(rank),(.992,.992,.09),(f-3.5,rank-4.5,.055),pale if (f+rank)%2==0 else black,.006))
# Inlaid corners, side medallions and rails.
for sign in [-1,1]:
    for x in [-4.21,4.21]:
        keep(box('Corner gold inlay',(.21,.21,.055),(x,sign*4.21,.035),gold,.02,(0,0,math.pi/4)))
    for i in range(-3,4):
        keep(box('Apron diamond',(.09,.028,.09),(i*1.06,sign*4.36,-.19),gold,.009,(0,math.pi/4,0)))
        keep(box('Side diamond',(.028,.09,.09),(sign*4.36,i*1.06,-.19),gold,.009,(math.pi/4,0,0)))
export('board',board)

active=hall_col
hall=[]
def add(o):hall.append(o);return o
add(cylinder('Dais lower',6.5,.18,(0,0,-.69),alabaster,96))
add(cylinder('Dais gold band',6.25,.065,(0,0,-.57),gold,96))
add(cylinder('Dais upper',5.95,.16,(0,0,-.49),alabaster,96))
for r in [5.2,5.6,5.84]:
    add(ring('Dais gold inlay',r,.018,-.402,gold))
# Hall modules stay beyond the playable board and out of the close camera.
for x in [-7,7]:
    for y in [3.9,10.2]:
        add(cylinder('Marble column',.34,5.4,(x,y,2.22),alabaster))
        for z in [-.35,-.20,4.82,4.98]:
            add(cylinder('Gilt capital',.48,.12,(x,y,z),gold))
        add(box('Column plinth',(.95,.95,.49),(x,y,-.55),alabaster,.045))
for cx in [-5.2,0,5.2]:
    coords=[(cx+2.25*math.cos(i*math.pi/32),9.6,4.3+2.25*math.sin(i*math.pi/32)) for i in range(33)]
    add(tube('Gilt arch',coords,.09,gold))
    add(tube('Arch inner fillet',[(cx+.92*(x-cx),y,4.3+.92*(z-4.3)) for x,y,z in coords],.028,gold))
paving=material('Hall | satin marble',(.70,.59,.53),.09,.43)
marble(paving,'Clouded cream',(.74,.665,.61),(.55,.39,.27),.6)
floor=add(box('Hall pavement',(100,100,.24),(0,0,-.91),paving,0))
for loop in floor.data.uv_layers.active.data:
    loop.uv *= 18
for z in [-.68,-.44]:
    add(box('Apse moulding',(44,.38,.075),(0,10.29,z),gold,.02))
add(box('Apse wall',(44,.35,11),(0,10.6,4.7),alabaster,.04))
for x in [-7.45,-2.6,2.6,7.45]:
    add(cylinder('Arcade shaft',.31,5,(x,9.6,1.75),alabaster))
    for z in [-.56,-.34,4.13,4.3]:
        add(cylinder('Arcade collar',.46,.12,(x,9.6,z),gold))
for x in [-5.2,0,5.2]:
    def cloth(i,t):
        u=i/16-1
        return (x+1.04*u,9.38+.074*math.cos(11*u+t)-.12*t,4.09-t*(4.40-.64*abs(u)))
    verts=[cloth(i,t) for t in (0,1) for i in range(33)]
    add(smooth(mesh('Velvet standard',verts,[(i,i+33,i+34,i+1) for i in range(32)],velvet)))
    for i in [1,31]:
        add(tube('Braid',[cloth(i,0),cloth(i,1)],.022,gold))
    for t in [.91,.98]:
        add(tube('Chevron',[cloth(i,t) for i in range(33)],.022,gold))
    crown=[(-.47,.27),(-.22,0),(0,.43),(.22,0),(.47,.27),(.35,-.27),(-.35,-.27),(-.47,.27)]
    add(tube('Crown embroidery',[(x+dx,9.16,1.24+dz) for dx,dz in crown],.047,gold))
    add(sphere('Heart ruby',(x,9.15,1.17),(.105,.06,.13),gem))

    add(box('Banner rail',(1.70,.12,.13),(x,9.49,4.09),gold,.025))
for x in [-5.85,5.85]:
    y=3.35
    add(cylinder('Brazier pedestal',.27,2.04,(x,y,.22),alabaster))
    add(sphere('Brazier bowl',(x,y,1.26),(.49,.49,.23),gold))
    for height in [-.71,1.04]:
        add(cylinder('Lamp collar',.32,.13,(x,y,height),gold))
    add(ring('Lamp lip',.46,.045,1.35,gold,(x,y)))
    add(smooth(sweep('Candle flame',[(1.38,x,y,.08,.08),(1.52,x,y,.18,.18),
        (1.66,x+.03,y,.14,.14),(1.78,x-.02,y,.08,.08),(2.04,x+.04,y,.005,.005)],glow,24)))
    add(sphere('Candle heart',(x,y-.105,1.54),(.115,.10,.16),hearth))
export('hall',hall)

# Editable complete opening position: 32 copies linked to the six masters per side.
for f,kind in enumerate('rnbqkbnr'):
    for side,rank,pawn_rank in [('w',1,2),('b',8,7)]:
        for typ,r in [(kind,rank),('p',pawn_rank)]:
            obj=masters[side+typ].copy();obj.data=masters[side+typ].data;army.objects.link(obj)
            obj.name=side+typ+'_'+ 'abcdefgh'[f]+str(r);obj.location=(f-3.5,r-4.5,.102)
            if side=='b':obj.rotation_euler.z=math.pi
# Hide the reusable library in the assembled scene (exports are already made).
library.hide_render=True;library.hide_viewport=True
active=lights
def area(name,loc,power,size,color,target=(0,0,0)):
    data=bpy.data.lights.new(name,'AREA');data.energy=power;data.shape='DISK';data.size=size;data.color=color
    o=bpy.data.objects.new(name,data);lights.objects.link(o);o.location=loc
    o.rotation_euler=(Vector(target)-o.location).to_track_quat('-Z','Y').to_euler()
area('Warm key',(-6,-3,11),1650,5,(1,.78,.53))
area('Cool rim',(6,4,8),1400,5,(.85,.91,1))
area('Soft fill',(3,-5,5),470,5,(1,.92,.78))
sun=bpy.data.lights.new('Clerestory sun','SUN')
sun.energy=1.65
sun.angle=math.radians(8)
sun.color=(1,.89,.74)
shaft=bpy.data.objects.new('Clerestory sunlight',sun)
lights.objects.link(shaft)
shaft.rotation_euler=Vector((.75,.4,-1)).to_track_quat('-Z','Y').to_euler()
cam=bpy.data.cameras.new('Royal hero');camera=bpy.data.objects.new('Royal hero',cam);lights.objects.link(camera)
camera.location=(0,-15.6,9.4);camera.rotation_euler=(Vector((0,0,.25))-camera.location).to_track_quat('-Z','Y').to_euler()
cam.lens=42;scene.camera=camera
scene.world=bpy.data.worlds.new('Daylight gallery');scene.world.color=(.65,.56,.46)
scene.render.resolution_x=1440;scene.render.resolution_y=900;scene.render.resolution_percentage=100
for screen in bpy.data.screens:
    for area_view in screen.areas:
        if area_view.type=='VIEW_3D':
            view=area_view.spaces.active
            view.region_3d.view_perspective='CAMERA'
            view.overlay.show_overlays=False
            view.shading.color_type='MATERIAL'
            view.shading.show_cavity=True
bpy.ops.wm.save_as_mainfile(filepath=str(SOURCE/'royal-arena.blend'))
files=sorted(OUT.glob('*.glb'))
expected={side+kind for side in 'wb' for kind in 'prnbqk'}|{'board','hall'}
if {p.stem for p in files}!=expected:raise RuntimeError('Unexpected GLB inventory')
manifest={'theme':'royal','generator':'Blender Python / original procedural geometry','squareSize':1,'pieces':12,'files':{p.name:p.stat().st_size for p in files}}
(OUT/'manifest.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf-8')
print('ROYAL_ASSETS_READY',json.dumps(manifest),flush=True)
