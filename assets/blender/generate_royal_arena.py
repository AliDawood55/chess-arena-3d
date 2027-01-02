"""Royal Arena: editable Blender scene and original game-ready glTF assets.
Run from a NEW background process:
blender -b --python-exit-code 1 --python assets/blender/generate_royal_arena.py
"""
from pathlib import Path
import math
import json
import sys
import bpy
from mathutils import Vector

if not bpy.app.background:
    raise RuntimeError("Use a separate background Blender session.")
ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "apps" / "web" / "public" / "models" / "royal"
SOURCE = ROOT / "assets" / "models" / "generated"
HALL_ONLY = "--hall-only" in (sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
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
ivory = material('Light | champagne porcelain', (.94,.81,.612), .055, .275)
obsidian = material('Dark | charcoal walnut', (.026,.021,.022), .12, .305)
black = material('Royal | black stone', (.025,.032,.045), .12, .28)
pale = material('Royal | pale marble', (.61,.48,.29), .12, .34)
velvet = material('Royal | oxblood velvet', (.33,.012,.025), .02, .72)
gem = material('Royal | garnet', (.35,.009,.032), .35, .22)
glow = material('Royal | amber flame', (1,.19,.015), .0, .4, 3.0)
eye = material('Royal | onyx details', (.008,.01,.014), .2, .28)

# Baked image colors: portable in GLB, not Blender-only procedural shader nodes.
def marble(mat, name, base, vein, phase):
    n=256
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
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments,ring_count=max(6,segments//2),radius=1,location=loc)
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
    return sweep(name,[(z,0,0,r,r) for r,z in profile],mat,36)

def tube(name,coords,r,mat):
    c=bpy.data.curves.new(name,'CURVE');c.dimensions='3D';c.resolution_u=8
    c.bevel_depth=r;c.bevel_resolution=1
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
    if HALL_ONLY and name != "hall": return
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:o.select_set(True)
    bpy.context.view_layer.objects.active=objects[0]
    target=OUT / (name+'.glb')
    bpy.ops.export_scene.gltf(filepath=str(target),export_format='GLB',use_selection=True,export_yup=True)
    if not target.is_file() or target.stat().st_size<1000:raise RuntimeError('Missing export '+name)
    print('ROYAL_EXPORT',name,target.stat().st_size,flush=True)

def staunton_head(kind, body, h):
    if kind=='p':
        return [sphere('Pawn ball',(0,0,h+.16),(.19,.19,.19),body)]
    if kind=='r':
        parts=[lathe('Parapet',[(.19,h-.08),(.267,h-.01),(.28,h+.03),(.28,h+.12),(.26,h+.14),(.19,h+.14),(.18,h+.105)],body)]
        for i in range(6):
            a=i*math.pi/3
            parts.append(box('Merlon',(.105,.151,.12),(.225*math.cos(a),.225*math.sin(a),h+.18),body,.012,(0,0,a)))
        return parts
    if kind=='n':
        # Sweep the crest, jaw and nose along the horse profile. Local +Y faces the opponent.
        neck=sweep('Arched neck',[(.23,0,0,.217,.235),(.32,0,0,.23,.24),
            (.44,0,-.02,.195,.222),(.57,0,-.074,.157,.184),(.70,0,-.091,.135,.154),
            (.82,0,-.057,.136,.154),(.91,0,-.014,.124,.131),(.975,0,.022,.084,.09)],body,24)
        head=sweep('Forehead and muzzle',[(.625,0,.267,.065,.066),(.66,0,.26,.103,.099),
            (.72,0,.241,.108,.126),(.78,0,.177,.106,.143),(.87,0,.095,.127,.138),
            (.93,0,.055,.132,.121),(.99,0,.021,.094,.091),(1.01,0,0,.04,.05)],body,24)
        parts=[neck,head,sphere('Cheek',(0,.045,.809),(.151,.148,.156),body,20)]
        for sign in [-1,1]:
            parts.append(sweep('Pointed ear',[(.92,.075*sign,-.012,.046,.062),
                (1.01,.085*sign,-.033,.04,.046),(1.116,.099*sign,-.066,.007,.007)],body,12))
            parts.append(sphere('Eye',(.119*sign,.142,.883),(.019,.023,.018),eye,12))
            parts.append(sphere('Nostril',(.082*sign,.324,.715),(.014,.015,.012),eye,10))
        for i,(y,z) in enumerate([(-.226,.43),(-.25,.509),(-.256,.585),(-.251,.66),(-.232,.738),(-.192,.812),(-.144,.881),(-.101,.933)]):
            tuft=sphere('Carved mane',(0,y,z),(.079,.065,.095),body,12)
            tuft.rotation_euler.x=-.36
            parts.append(tuft)
        return parts
    if kind=='b':
        mitre=lathe('Slotted mitre',[(.09,h),(.155,h+.04),(.196,h+.117),(.201,h+.163),
            (.186,h+.215),(.148,h+.277),(.065,h+.375),(.026,h+.406)],body)
        cut=box('Mitre cutter',(.056,.55,.31),(.068,0,h+.276),None,0,(0,.58,0))
        mod=mitre.modifiers.new('Mitre cut','BOOLEAN')
        mod.operation='DIFFERENCE'
        mod.object=cut
        bpy.context.view_layer.objects.active=mitre
        bpy.ops.object.modifier_apply(modifier=mod.name)
        bpy.data.objects.remove(cut,do_unlink=True)
        return [bevel(mitre,.004,2),sphere('Bishop tip',(0,0,h+.425),(.048,)*3,body,16)]
    if kind=='q':
        # Eight tapered points around a recessed dome, with a single finial.
        crown=sweep('Coronet',[(h,0,0,.129,.129),(h+.09,0,0,.206,.206),
            (h+.18,0,0,.255,.255),(h+.185,0,0,.218,.218),(h+.09,0,0,.142,.142)],body,64)
        for v in crown.data.vertices:
            if v.co.z>h+.16:
                a=math.atan2(v.co.y,v.co.x)
                v.co.z+=.119*(.5+.5*math.cos(8*a))**2
        crown.data.update()
        return [crown,sphere('Diadem',(0,0,h+.156),(.149,.149,.137),body),
                sphere('Queen tip',(0,0,h+.326),(.064,)*3,gold,16)]
    return [lathe('King crown',[(.13,h),(.207,h+.058),(.215,h+.11),(.194,h+.155),
                (.143,h+.193),(.065,h+.21)],body),
            box('Cross stem',(.086,.082,.31),(0,0,h+.35),gold,.012),
            box('Cross arms',(.26,.081,.078),(0,0,h+.394),gold,.012)]


def piece(kind,side):
    body=ivory if side=='w' else obsidian
    r,h={'p':(.276,.428),'r':(.324,.73),'n':(.321,.285),'b':(.326,.718),
         'q':(.352,.957),'k':(.366,1.006)}[kind]
    foot=[(.91*r,0),(.984*r,.016),(r,.048),(.99*r,.078),(.93*r,.099),
          (.85*r,.11),(.85*r,.138),(.91*r,.156),(.88*r,.185),(.78*r,.21),(.65*r,.233)]
    if kind=='n':
        foot.extend([(.72*r,.246),(.76*r,.272),(.7*r,h)])
    elif kind=='r':
        foot.extend([(.59*r,.266),(.55*r,.43),(.55*r,.59),(.64*r,.67)])
    else:
        span=h-.233
        foot.extend([(r*rr,.233+span*t) for rr,t in [
            (.54,.09),(.448,.24),(.369,.49),(.357,.67),(.398,.81),(.48,.87),
            (.63,.91),(.696,.944),(.68,.981),(.56,1)]])
    parts=[lathe('Turned foot and stem',foot,body)]
    parts.extend(staunton_head(kind,body,h))
    master=join_parts(side+kind,parts)
    if kind=='n':
        from mathutils import Matrix
        master.data.transform(Matrix.Rotation(-1.04,4,'Z'))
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
    for i in [-3,0,3]:
        keep(box('Apron diamond',(.09,.028,.09),(i*1.06,sign*4.36,-.19),gold,.009,(0,math.pi/4,0)))
        keep(box('Side diamond',(.028,.09,.09),(sign*4.36,i*1.06,-.19),gold,.009,(math.pi/4,0,0)))
export('board',board)

active=hall_col
hall=[]
def add(o):hall.append(o);return o
add(cylinder('Dais lower',6.5,.18,(0,0,-.69),alabaster,96))
add(cylinder('Dais gold band',6.25,.065,(0,0,-.57),gold,96))
add(cylinder('Dais upper',5.95,.16,(0,0,-.49),alabaster,96))
for r in [5.45,5.84]:
    add(ring('Dais gold inlay',r,.018,-.402,gold))
# Hall modules stay beyond the playable board and out of the close camera.
for x in [-8.9,8.9]:
    for y in [5.6]:
        add(cylinder('Marble column',.34,5.4,(x,y,2.22),alabaster))
        for z in [-.35,-.20,4.82,4.98]:
            add(cylinder('Gilt capital',.48,.12,(x,y,z),gold))
        add(box('Column plinth',(.95,.95,.49),(x,y,-.55),alabaster,.045))
for cx in [-5.2,0,5.2]:
    coords=[(cx+2.25*math.cos(i*math.pi/32),14.8,4.3+2.25*math.sin(i*math.pi/32)) for i in range(33)]
    add(tube('Gilt arch',coords,.09,gold))
    add(tube('Arch inner fillet',[(cx+.92*(x-cx),y,4.3+.92*(z-4.3)) for x,y,z in coords],.028,gold))
paving=material('Hall | satin marble',(.70,.59,.53),.09,.43)
marble(paving,'Clouded cream',(.74,.665,.61),(.55,.39,.27),.6)
floor=add(box('Hall pavement',(100,100,.24),(0,0,-.91),paving,0))
for loop in floor.data.uv_layers.active.data:
    loop.uv *= 18
for z in [-.68,-.44]:
    add(box('Apse moulding',(44,.38,.075),(0,15.49,z),gold,.02))
add(box('Apse wall',(44,.35,11),(0,15.8,4.7),alabaster,.04))
# Set the architecture deeper into the court; keep the central dais intact.
# Low relief, a continuous cornice and wider side piers give the apse depth.
for cx in [-5.2,0,5.2]:
    add(box('Apse recessed field',(4.55,.13,6.7),(cx,15.48,2.7),pale,.06))
    for x in [cx-2.33,cx+2.33]:
        add(box('Recess gilt stile',(.075,.08,6.7),(x,15.34,2.7),gold,.01))
for z in [6.9,7.18]:
    add(box('Gallery cornice',(44,.48,.13),(0,15.39,z),gold,.025))
add(box('Gallery entablature',(44,.40,.22),(0,15.48,7.04),alabaster,.025))
for x in [-11.2,11.2]:
    add(box('Outer pilaster',(.85,.53,7.35),(x,15.25,2.9),alabaster,.05))
    for z in [-.56,6.4]:
        add(box('Pilaster collar',(1.05,.65,.16),(x,15.19,z),gold,.025))
for radius in [7.8,9.6]:
    add(ring('Court floor inlay',radius,.012,-.783,gold))
for x in [-7.45,-2.6,2.6,7.45]:
    add(cylinder('Arcade shaft',.31,5,(x,14.8,1.75),alabaster))
    for z in [-.56,-.34,4.13,4.3]:
        add(cylinder('Arcade collar',.46,.12,(x,14.8,z),gold))
for x in [-5.2,0,5.2]:
    def cloth(i,t):
        u=i/16-1
        return (x+1.04*u,14.58+.074*math.cos(11*u+t)-.12*t,4.09-t*(4.40-.64*abs(u)))
    verts=[cloth(i,t) for t in (0,1) for i in range(33)]
    add(smooth(mesh('Velvet standard',verts,[(i,i+33,i+34,i+1) for i in range(32)],velvet)))
    for i in [1,31]:
        add(tube('Braid',[cloth(i,0),cloth(i,1)],.022,gold))
    for t in [.91,.98]:
        add(tube('Chevron',[cloth(i,t) for i in range(33)],.022,gold))
    crown=[(-.47,.27),(-.22,0),(0,.43),(.22,0),(.47,.27),(.35,-.27),(-.35,-.27),(-.47,.27)]
    add(tube('Crown embroidery',[(x+dx,14.36,1.24+dz) for dx,dz in crown],.047,gold))
    add(sphere('Heart ruby',(x,14.35,1.17),(.105,.06,.13),gem))

    add(box('Banner rail',(1.70,.12,.13),(x,14.69,4.09),gold,.025))
for x in [-7.6,7.6]:
    y=6.1
    add(cylinder('Brazier pedestal',.27,2.04,(x,y,.22),alabaster))
    add(sphere('Brazier bowl',(x,y,1.26),(.49,.49,.23),gold))
    for height in [-.71,1.04]:
        add(cylinder('Lamp collar',.32,.13,(x,y,height),gold))
    add(ring('Lamp lip',.46,.045,1.35,gold,(x,y)))
    add(smooth(sweep('Candle flame',[(1.38,x,y,.08,.08),(1.52,x,y,.18,.18),
        (1.66,x+.03,y,.14,.14),(1.78,x-.02,y,.08,.08),(2.04,x+.04,y,.005,.005)],glow,24)))
    add(sphere('Candle heart',(x,y-.105,1.54),(.115,.10,.16),hearth))
# Batch repeated architecture per material for the web, keep the source editable.
modules={}
for part in hall:
    if not part.name.startswith('Brazier bowl'):
        modules.setdefault(part.data.materials[0],[]).append(part)
batches=[o for o in hall if o.name.startswith('Brazier bowl')]
for mat,group in modules.items():
    copies=[]
    for o in group:
        clone=o.copy()
        clone.data=o.data.copy()
        hall_col.objects.link(clone)
        copies.append(clone)
    batches.append(join_parts('Gallery '+mat.name,copies))
export('hall',batches)
for batch in batches:
    if batch not in hall:
        bpy.data.objects.remove(batch,do_unlink=True)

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
# Two mirrored inspection cameras for the editable Blender scene.
for side,sign in [('White',-1),('Black',1)]:
    data=bpy.data.cameras.new(side+' player view');view=bpy.data.objects.new(side+' player view',data);lights.objects.link(view)
    view.location=(0,sign*13.4,12.6);view.rotation_euler=(Vector((0,0,.44))-view.location).to_track_quat('-Z','Y').to_euler();data.lens=38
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
def study_scene():
    study=bpy.data.scenes.new('Staunton | Studio')
    study.world=scene.world.copy()
    study.world.use_nodes=True
    background=next(node for node in study.world.node_tree.nodes if node.type=='BACKGROUND')
    background.inputs[0].default_value=(.85,.77,.67,1)
    study.use_fake_user=True
    for row,side in enumerate('wb'):
        for i,kind in enumerate('rnbqkp'):
            model=masters[side+kind].copy()
            study.collection.objects.link(model)
            model.location=((i-2.5)*1.03,0,1.84*row)
            model.rotation_euler.z=math.radians(116 if kind=='n' else 0)
    for light in lights.objects:
        if light.type=='LIGHT':
            study.collection.objects.link(light)
    camera_data=bpy.data.cameras.new('Silhouettes')
    camera_data.type='ORTHO'
    camera_data.ortho_scale=6.55
    lens=bpy.data.objects.new('Silhouettes',camera_data)
    study.collection.objects.link(lens)
    lens.location=(0,-12,4.4)
    lens.rotation_euler=(Vector((0,0,1.68))-lens.location).to_track_quat('-Z','Y').to_euler()
    study.camera=lens
    study.render.resolution_x=1600
    study.render.resolution_y=970
    study.render.resolution_percentage=100
    return study

study_scene()
bpy.ops.wm.save_as_mainfile(filepath=str(SOURCE/'royal-arena.blend'))
files=sorted(OUT.glob('*.glb'))
expected={side+kind for side in 'wb' for kind in 'prnbqk'}|{'board','hall'}
if {p.stem for p in files}!=expected:raise RuntimeError('Unexpected GLB inventory')
manifest={'theme':'royal','generator':'Blender Python / original procedural geometry','squareSize':1,'pieces':12,'files':{p.name:p.stat().st_size for p in files}}
(OUT/'manifest.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf-8')
print('ROYAL_ASSETS_READY',json.dumps(manifest),flush=True)
