"""Generate 20 original Royal shop sets from the existing Staunton masters.
The free Royal assets are read-only. Each GLB has 12 named, grounded roots.
Run Blender in background from any working directory.
"""
import bpy, math, json, sys
from pathlib import Path
from mathutils import Vector
ROOT=Path(__file__).resolve().parents[2]
SOURCE=ROOT/'apps/web/public/models/royal'
OUT=ROOT/'apps/web/public/models/shop'
OUT.mkdir(parents=True,exist_ok=True)
CAT=json.loads((ROOT/'assets/blender/shop_catalog.json').read_text(encoding='utf8'))
TYPES='prnbqk'
KEYS=[s+k for s in 'wb' for k in TYPES]
PI=math.pi
bpy.ops.wm.read_factory_settings(use_empty=True)

def linear(c):
    c=int(c,16)/255
    return c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4

def color(h):
    return tuple(linear(h[i:i+2]) for i in (1,3,5))

def material(name,h,metal=.1,rough=.4,emission=0):
    m=bpy.data.materials.new(name);m.use_nodes=True
    c=color(h);m.diffuse_color=(*c,1)
    p=m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value=(*c,1)
    p.inputs['Metallic'].default_value=metal
    p.inputs['Roughness'].default_value=rough
    if emission:
        p.inputs['Emission Color'].default_value=(*c,1)
        p.inputs['Emission Strength'].default_value=emission
    return m

masters={}
for key in KEYS:
    bpy.ops.import_scene.gltf(filepath=str(SOURCE/(key+'.glb')))
    objects=list(bpy.context.selected_objects)
    meshes=[o for o in objects if o.type=='MESH']
    if len(meshes)!=1:raise RuntimeError('Unexpected original master '+key)
    o=meshes[0]; data=o.data.copy()
    data.transform(o.matrix_world);data.use_fake_user=True
    masters[key]=(data,[m.name for m in o.data.materials])
    for o in objects:bpy.data.objects.remove(o,do_unlink=True)

def mesh(name,vertices,faces,mat,parent=None):
    data=bpy.data.meshes.new(name);data.from_pydata(vertices,[],faces);data.update()
    o=bpy.data.objects.new(name,data);bpy.context.collection.objects.link(o)
    data.materials.append(mat)
    if parent:o.parent=parent
    return o

# Each family uses a different radial collar profile, tooth count and crest
# silhouette. Keep them inside the normal base envelope and retain readable
# pawn/rook/knight/bishop/queen/king silhouettes.
motifs={
 'ice':(8,1,.032,.070,.015), 'flame':(7,2,.035,.085,.022),
 'dune':(3,3,.012,.036,.010), 'bolt':(6,4,.036,.062,.018),
 'wave':(5,5,.020,.048,.021), 'scale':(10,6,.028,.047,.011),
 'feather':(8,7,.025,.077,.022), 'coil':(4,8,.019,.051,.020),
 'block':(4,9,.038,.043,.001), 'leaf':(6,10,.024,.065,.013),
 'moon':(4,11,.028,.070,.016), 'sun':(12,12,.034,.062,.003),
 'star':(5,13,.034,.078,.006), 'halo':(2,14,.015,.040,.002),
 'prism':(9,15,.032,.065,.006), 'pyramid':(4,16,.040,.060,.001),
 'blade':(6,17,.027,.080,.025), 'rune':(8,18,.030,.045,.004),
 'gear':(14,19,.035,.042,.002), 'diamond':(6,20,.039,.070,.003)
}

def collar(root,key,theme,accent):
    n,variant,depth,height,wave=motifs[theme['motif']]
    radius={'p':.276,'r':.324,'n':.321,'b':.326,'q':.352,'k':.366}[key[1]]
    # Profile around the lower pedestal; asymmetry is ornamental only.
    N=n*8; vertices=[];faces=[]
    for j in range(4):
        for i in range(N):
            a=2*PI*i/N
            phase=math.cos(n*a)
            if theme['motif'] in ('block','gear','rune','bolt'):
                phase=1 if phase>.15 else -1
            elif theme['motif'] in ('ice','diamond','star','pyramid'):
                phase=2*abs(phase)-1
            z=(.10,.125,.155,.175)[j]+wave*math.sin(n*a+variant*.27)*(j/3)
            r=radius*(.87,.96,.95,.82)[j]+depth*phase*(.3,1,1,.2)[j]
            vertices.append((r*math.cos(a),r*math.sin(a),z))
    for j in range(3):
        for i in range(N):
            k=(i+1)%N;faces.append((j*N+i,j*N+k,(j+1)*N+k,(j+1)*N+i))
    mesh('Collar_'+theme['motif']+'_'+key,vertices,faces,accent,root)
    # Raised insignia on the base shoulders: each has an independent motif
    # silhouette derived from its own profile, rather than a texture swap.
    verts=[];faces=[]
    for i in range(n):
        a=2*PI*i/n; r=radius*.84
        radial=Vector((math.cos(a),math.sin(a),0))
        tangent=Vector((-math.sin(a),math.cos(a),0))
        c=radial*r+Vector((0,0,.174))
        w=min(.047,r*.8/n*PI)
        skew=wave*1.3
        style=theme['motif']
        if style in ('gear','block','rune','dune'):
            outline=[(-w,0),(w,0),(w,height*.70),(-w,height*.70)]
        elif style in ('moon','coil','halo','wave'):
            outline=[(-w,0),(w,0),(w*.80,height*.48),(w*.16,height),(-w*.36,height*.80),(-w*.12,height*.35)]
        elif style in ('ice','prism','diamond','pyramid','star'):
            outline=[(-w,height*.25),(0,0),(w,height*.25),(0,height)]
        else:
            outline=[(-w,0),(w,0),(w*.55,height*.52),(skew,height),(-w*.42,height*.48)]
        first=len(verts);L=len(outline)
        for side in (-1,1):
            for x,z in outline:
                v=c+tangent*x+radial*(.013*side)+Vector((0,0,z));verts.append(tuple(v))
        faces.append(tuple(first+j for j in range(L-1,-1,-1)))
        faces.append(tuple(first+L+j for j in range(L)))
        for j in range(L):
            k=(j+1)%L;faces.append((first+j,first+k,first+L+k,first+L+j))
    mesh('Insignia_'+theme['motif']+'_'+key,verts,faces,accent,root)

def emblem_outline(style,w,h):
    if style=='ice':return [(-w,0),(-w*.45,h*.38),(0,h),(w*.48,h*.42),(w,0),(0,-h*.14)]
    if style=='flame':return [(-w,0),(-w*.70,h*.43),(-w*.10,h*.56),(w*.32,h),(w*.42,h*.35),(w,0),(0,-h*.20)]
    if style=='dune':return [(-w,0),(-w,h*.18),(-w*.55,h*.18),(-w*.55,h*.48),(w*.1,h*.48),(w*.1,h*.75),(w,h*.75),(w,0)]
    if style=='bolt':return [(-w,0),(w*.1,h*.56),(-w*.5,h*.56),(w*.7,h),(w*.15,h*.42),(w*.8,h*.42),(0,-h*.10)]
    if style in ('wave','coil','moon','halo'):
        return [(-w,0),(-w*.5,h*.63),(0,h),(w*.7,h*.75),(w*.25,h*.48),(0,h*.23),(w,0),(w*.5,-h*.16)]
    if style in ('scale','leaf','feather','blade'):
        return [(-w,0),(-w*.8,h*.44),(0,h),(w*.8,h*.50),(w,0),(0,-h*.18)]
    if style in ('star','sun'):
        return [(math.cos(i*PI/5)*w*(1 if i%2==0 else .45),h*.45+math.sin(i*PI/5)*h*.54*(1 if i%2==0 else .45)) for i in range(10)]
    if style in ('prism','pyramid','diamond'):
        return [(-w,h*.35),(0,h),(w,h*.35),(0,-h*.18)]
    if style=='gear':
        return [(math.cos(i*PI/8)*w*(1 if i%2==0 else .73),h*.44+math.sin(i*PI/8)*h*.50*(1 if i%2==0 else .73)) for i in range(16)]
    if style=='rune':return [(-w,0),(-w,h),(0,h*.7),(w,h),(w,0),(0,h*.25)]
    return [(-w,0),(-w,h*.76),(0,h),(w,h*.76),(w,0)]

def extrude_emblem(verts,faces,outline,center,radial,tangent,depth):
    offset=len(verts);L=len(outline)
    for d in (-depth,depth):
        for x,z in outline:verts.append(tuple(center+tangent*x+radial*d+Vector((0,0,z))))
    faces.append(tuple(offset+j for j in range(L-1,-1,-1)))
    faces.append(tuple(offset+L+j for j in range(L)))
    for j in range(L):
        k=(j+1)%L;faces.append((offset+j,offset+k,offset+L+k,offset+L+j))

def upper_ornament(root,key,theme,accent):
    # These visible crests are sculpted from the twenty silhouettes above.
    # Stay below piece heads and within the original 0.95-square envelope.
    radius,z,h={'p':(.142,.27,.105),'r':(.203,.37,.16),'n':(.200,.26,.11),
      'b':(.140,.40,.22),'q':(.151,.52,.25),'k':(.157,.55,.27)}[key[1]]
    style=theme['motif'];n=4 if style in ('gear','sun','ice','prism','diamond','scale') else 3
    verts=[];faces=[]
    for i in range(n):
        a=2*PI*i/n+PI/4;radial=Vector((math.cos(a),math.sin(a),0));tangent=Vector((-math.sin(a),math.cos(a),0))
        extrude_emblem(verts,faces,emblem_outline(style,.058,h),radial*radius+Vector((0,0,z)),radial,tangent,.018)
    mesh('Crest_'+style+'_'+key,verts,faces,accent,root)

def board_decoration(theme,accent):
    root=bpy.data.objects.new('board-decor',None);bpy.context.collection.objects.link(root)
    verts=[];faces=[]
    for side in range(4):
        a=side*PI/2;radial=Vector((math.cos(a),math.sin(a),0));tangent=Vector((-math.sin(a),math.cos(a),0))
        # Place a row of small decorative reliefs on the vertical apron,
        # safely outside the 64 squares, click targets and coordinates.
        for x in (-3.71,-2.65,-1.59,-.53,.53,1.59,2.65,3.71):
            center=radial*4.365+tangent*x+Vector((0,0,-.25))
            extrude_emblem(verts,faces,emblem_outline(theme['motif'],.112,.115),center,radial,tangent,.016)
    mesh('Apron_'+theme['motif'],verts,faces,accent,root)
    return root

def make_piece(key,theme,body,accent,ink):
    root=bpy.data.objects.new(key,None);bpy.context.collection.objects.link(root)
    data,names=masters[key];data=data.copy()
    o=bpy.data.objects.new('Body_'+key,data);bpy.context.collection.objects.link(o);o.parent=root
    for i,name in enumerate(names):
        o.data.materials[i]=accent if 'gold' in name.lower() else ink if 'details' in name.lower() else body
    collar(root,key,theme,accent)
    upper_ornament(root,key,theme,accent)
    return root

def export(theme,roots):
    bpy.ops.object.select_all(action='DESELECT')
    for root in roots:
        root.select_set(True)
        for child in root.children_recursive:child.select_set(True)
    bpy.context.view_layer.objects.active=roots[0]
    path=OUT/(theme['id']+'.glb')
    bpy.ops.export_scene.gltf(filepath=str(path),export_format='GLB',use_selection=True,export_yup=True,export_animations=False)
    if not path.is_file() or path.stat().st_size<10000:raise RuntimeError('Invalid pack '+theme['id'])
    print('SHOP_EXPORT',theme['id'],path.stat().st_size,flush=True)
    return path.stat().st_size

def cube(name,loc,scale,mat):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc)
    o=bpy.context.object;o.name=name;o.scale=scale;o.data.materials.append(mat)
    return o

def preview(theme,roots,mats,decor):
    # Small actual model render of 6 representative pieces on a 4x4 board.
    # Exported game meshes are used directly, no external textures or AI art.
    for root in roots:
        for child in root.children_recursive:child.hide_render=True
    decor.scale=(.5,.5,.5)
    lookup={r.name:r for r in roots}
    positions=[('wn',-1.4,-.8),('wq',-.45,-.8),('wk',.50,-.8),('bk',-.55,.70),('bq',.40,.70),('bn',1.35,.70)]
    for key,x,y in positions:
        root=lookup[key];root.location=(x,y,.08)
        for child in root.children_recursive:child.hide_render=False
        if key[0]=='b':root.rotation_euler.z=PI
    light,dark,frame=mats
    cube('Preview plinth',(0,0,-.18),(4.35,4.35,.28),frame)
    for i in range(4):
        for j in range(4):
            cube('Preview tile',(i-1.5,j-1.5,0),(.995,.995,.12),light if (i+j)%2==0 else dark)
    bpy.ops.object.camera_add(location=(5,-8,6.8))
    cam=bpy.context.object;cam.rotation_euler=(Vector((0,0,.38))-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.type='ORTHO';cam.data.ortho_scale=6.7
    scene=bpy.context.scene;scene.camera=cam
    scene.render.engine='BLENDER_WORKBENCH'
    scene.view_settings.view_transform='Standard'
    scene.view_settings.exposure=.35
    shade=scene.display.shading
    shade.light='STUDIO';shade.color_type='MATERIAL';shade.show_shadows=True
    shade.show_cavity=True;shade.cavity_type='BOTH';shade.show_specular_highlight=True
    shade.background_type='WORLD';scene.world=bpy.data.worlds.new('Preview world');scene.world.color=(.10,.12,.16)
    scene.render.resolution_x=480;scene.render.resolution_y=360;scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG';scene.render.filepath=str(OUT/(theme['id']+'.png'))
    bpy.ops.render.render(write_still=True)

sizes={}
for theme in CAT:
    bodyW=material(theme['id']+' white',theme['white'],theme['metal'],theme['roughness'])
    bodyB=material(theme['id']+' black',theme['black'],theme['metal'],theme['roughness'])
    accent=material(theme['id']+' accent',theme['accent'],min(.85,theme['metal']+.15),.25,.08 if theme['motif'] in ('ice','flame','star','prism') else 0)
    ink=material(theme['id']+' details','#101318',.1,.35)
    roots=[make_piece(k,theme,bodyW if k[0]=='w' else bodyB,accent,ink) for k in KEYS]
    decor=board_decoration(theme,accent)
    sizes[theme['id']]=export(theme,roots+[decor])
    if '--no-previews' not in sys.argv:
        preview(theme,roots,[material(theme['id']+' board '+k,theme[k],.15,theme['roughness']) for k in ('light','dark','frame')],decor)
    bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
    # Keep only the source masters and currently referenced material data.
    for data in list(bpy.data.meshes):
        if data.users==0:bpy.data.meshes.remove(data)
    for m in list(bpy.data.materials):
        if m.users==0:bpy.data.materials.remove(m)
(OUT/'manifest.json').write_text(json.dumps({'version':1,'packs':sizes},indent=2)+'\n',encoding='utf8')
print('SHOP_GENERATED',len(sizes),sum(sizes.values()),flush=True)
