"""Builds public/models/driver_head_<name>.glb, a race driver's head, from a portrait model of millions of triangles.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python scripts/driver_head_blender.py -- nico

Cuts it off above the collar, tells the helmet's paint from everything else, fuses the hair, face and helmet into one
skin, thins that and bakes the colors onto it. The picture's alpha marks the paint, which src/raceDriver.js colors.
The collar of driver_body_blender.py hides the foot of the neck.
A new head needs an entry in HEADS and one in src/raceDriver.js. find_paint and thin tell the parts apart by Nico's colors
(yellow paint, black hair) and by where they are in a portrait framed like his, so look at each result.
Steps pass files to each other in a temporary folder. In here the nose points to -Y and up is +Z.
The picture is 512 px on purpose: half of it is the face. shrink_textures.py knows (LARGER).
"""
import glob
import math
import os
import sys
import tempfile

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
# Every head: the source's file name in originals/3d models, and two points (y, z) on the line that cuts the neck just
# above the collar, in front and behind.
HEADS = {
    'nico': {'source': 'Meshy_AI_Yellow_Signal_*.glb', 'cut': ((-.177, -.200), (.233, -.123))},
}
NAME = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else 'nico'
SOURCE = glob.glob(os.path.join(ROOT, 'originals', '3d models', HEADS[NAME]['source']))[0]
TARGET = os.path.join(ROOT, 'public', 'models', f'driver_head_{NAME}.glb')
(FRONT_Y, FRONT_Z), (BACK_Y, BACK_Z) = HEADS[NAME]['cut']
TILT = (BACK_Z - FRONT_Z) / (BACK_Y - FRONT_Y)
def cut_z(y): return FRONT_Z + (y - FRONT_Y) * TILT
TRIANGLES = 1200  # the neck tube adds 20
# How much of them each part is worth, 0 to 100.
T_SHELL, T_HAIR, T_SKIN = 35, 38, 92
VOX = .0095  # finest detail that survives the fusing
S = tempfile.mkdtemp() + '/'


def cut():
    """Off above the collar, plus a lighter working copy."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SOURCE)
    o=[o for o in bpy.data.objects if o.type=='MESH'][0]
    bpy.context.view_layer.objects.active=o; o.select_set(True)
    o.parent=None
    bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    bm=bmesh.new(); bm.from_mesh(o.data)
    a=Vector((0,FRONT_Y,FRONT_Z)); b=Vector((0,BACK_Y,BACK_Z)); d=(b-a).normalized(); n=Vector((1,0,0)).cross(d)
    if n.z<0: n=-n
    bmesh.ops.bisect_plane(bm,geom=bm.verts[:]+bm.edges[:]+bm.faces[:],plane_co=a,plane_no=n,clear_inner=True)
    bm.to_mesh(o.data); bm.free(); print('CUT',len(o.data.polygons))
    o.name='High'
    for i in bpy.data.images:
        print(i.name,i.size[:])
        if i.size[0]>4096: i.scale(4096,4096)
        i.pack()
    # fast 150k working copy
    m=o.copy(); m.data=o.data.copy(); m.name='Mid'; bpy.context.collection.objects.link(m)
    bpy.context.view_layer.objects.active=m; o.select_set(False); m.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=1e-5); bpy.ops.object.mode_set(mode='OBJECT')
    q=m.modifiers.new('d','DECIMATE'); q.ratio=150000/len(m.data.polygons); bpy.ops.object.modifier_apply(modifier='d')
    print('MID',len(m.data.polygons))
    bpy.ops.wm.save_as_mainfile(filepath=S+'head_cut.blend'); print('SAVED')


def read_colors():
    """The color at every point."""
    bpy.ops.wm.open_mainfile(filepath=S+'head_cut.blend')
    o=bpy.data.objects['High']; me=o.data; n=len(me.vertices)
    img=bpy.data.images['Image_0']; w,h=img.size; px=np.empty(w*h*4,np.float32); img.pixels.foreach_get(px); px=px.reshape(h,w,4)[:,:,:3]
    L=len(me.loops); uv=np.empty(L*2,np.float32); me.uv_layers[0].data.foreach_get('uv',uv); uv=uv.reshape(-1,2)
    vi=np.empty(L,np.int32); me.loops.foreach_get('vertex_index',vi)
    vuv=np.zeros((n,2),np.float32); vuv[vi]=uv
    c=px[np.clip((vuv[:,1]*h).astype(int),0,h-1),np.clip((vuv[:,0]*w).astype(int),0,w-1)]
    co=np.empty(n*3,np.float32); me.vertices.foreach_get('co',co); co=co.reshape(-1,3)
    np.savez(S+'v.npz',c=c,co=co)


def find_paint():
    """Which points are helmet paint. Dark chips in it are painted over."""
    bpy.ops.wm.open_mainfile(filepath=S+'head_cut.blend')
    d=np.load(S+'v.npz'); c,co=d['c'],d['co']; o=bpy.data.objects['High']; me=o.data; n=len(co)
    e=np.empty(len(me.edges)*2,np.int32); me.edges.foreach_get('vertices',e); e=e.reshape(-1,2)
    _,inv=np.unique(np.round(co,6),axis=0,return_inverse=True); inv=inv.ravel(); m=inv.max()+1
    def comps(mask):
        wm=np.zeros(m,bool); wm[inv[mask]]=True
        a,b=inv[e[:,0]],inv[e[:,1]]; k=wm[a]&wm[b]&(a!=b); a,b=a[k],b[k]; lab=np.arange(m)
        while True:
            old=lab.copy(); np.minimum.at(lab,a,lab[b]); np.minimum.at(lab,b,lab[a]); lab=lab[lab]
            if (old==lab).all(): break
        l=lab[inv]; l[~mask]=-1; return l
    mx=c.max(1); sat=(mx-c.min(1))/np.maximum(mx,1e-4); lum=c@np.array([.3,.59,.11])
    x,y,z=co.T
    opening=(abs(x)<.34)&(y<-.02)&(z<.5)
    paint=(sat>.72)&(mx>.4)&(c[:,0]>c[:,2])&~((abs(x)<.30)&(y<-.08)&(z<.45))&(z>-.12)
    # keep only big paint pieces (drops skin and hair specks)
    l=comps(paint); u,k=np.unique(l[l>=0],return_counts=True); big=u[k>20000]; print('paint comps',sorted(k)[-6:]); paint=np.isin(l,big)
    # non-paint islands: dark small ones are chips
    rest=~paint; l=comps(rest); u,ix,k=np.unique(l[l>=0],return_index=True,return_counts=True)
    ids=np.nonzero(l>=0)[0]; order=np.argsort(l[ids]); sp=np.split(ids[order],np.cumsum(k)[:-1]); filled=0
    for v in sorted(sp,key=len,reverse=True):
        p=co[v]; s=float(np.median(lum[v])); 
        if len(v)>500: print(len(v),round(s,2),round(float(np.median(sat[v])),2),p.min(0).round(2),p.max(0).round(2))
        if len(v)<60000 and (s<.45 or len(v)<150): paint[v]=True; filled+=1
        elif len(v)<150: paint[v]=True
    print('filled',filled,'paint share',paint.mean())
    med=np.median(lum[paint]); shade=np.clip(lum/med,.86,1.08); shade[lum<.4*1]=1
    col=c.copy(); col[paint]=(shade[paint]*.8)[:,None]
    np.savez(S+'v2.npz',paint=paint,col=col)
    at=me.color_attributes.new('Clean','FLOAT_COLOR','POINT'); at.data.foreach_set('color',np.c_[col,paint].astype(np.float32).ravel())
    bpy.ops.wm.save_as_mainfile(filepath=S+'head_clean.blend')


def thin():
    """Fuse, press the buttons flat, drop what is hidden, thin."""
    bpy.ops.wm.open_mainfile(filepath=S+'head_clean.blend')
    hi=bpy.data.objects['High']; mid=bpy.data.objects['Mid']
    v2=np.load(S+'v2.npz'); v1=np.load(S+'v.npz'); col,paint,co=v2['col'],v2['paint'],v1['co']; raw=v1['c']
    # ---- tidy the high mesh colours: no yellow glints in the hair
    lum=raw@np.array([.3,.59,.11]); sat=(raw.max(1)-raw.min(1))/np.maximum(raw.max(1),1e-4)
    x,y,z=co.T
    glint=(~paint)&(sat>.8)&(lum>.2)&(y>-.05)&(z<.2)&((abs(x)<.40))
    col[glint]=(.09,.07,.065)
    neck=(~paint)&(sat>.74)&(lum>.2)&(z<0)&(y<=-.05); col[neck]=(.86,.52,.33)
    collar=paint&(z<-.09)
    paint=paint&~collar; col[collar]=(.80,.47,.29)
    hi.data.color_attributes['Clean'].data.foreach_set('color',np.c_[col,paint].astype(np.float32).ravel())
    # ---- classes on the working copy: 0 shell+rubber, 1 hair/dark inside, 2 skin, 3 collar
    kd=KDTree(len(co)//2+1)
    for i in range(0,len(co),2): kd.insert(co[i],i)
    kd.balance(); print('kd')
    bm=bmesh.new(); bm.from_mesh(mid.data); bm.verts.ensure_lookup_table()
    idx=np.array([kd.find(v.co)[1] for v in bm.verts]); mp=paint[idx]; ml=lum[idx]; ms=sat[idx]; mc=np.array([v.co[:] for v in bm.verts])
    print('nearest')
    # collar scraps out, the cut closed, then everything fused into one skin
    kill=[v for v in bm.verts if collar[idx[v.index]] or (mc[v.index,2]< -.12 and np.hypot(mc[v.index,0],mc[v.index,1]-.02)>.215)]
    bmesh.ops.delete(bm,geom=kill,context='VERTS')
    bmesh.ops.holes_fill(bm,edges=[e for e in bm.edges if e.is_boundary],sides=0)
    bm.to_mesh(mid.data); bpy.context.view_layer.objects.active=mid
    for o in bpy.data.objects: o.select_set(o==mid)
    mid.data.remesh_voxel_size=VOX; mid.data.remesh_voxel_adaptivity=0; bpy.ops.object.voxel_remesh()
    q=mid.modifiers.new('s','SMOOTH'); q.factor=.5; q.iterations=2; bpy.ops.object.modifier_apply(modifier='s')
    bm.free(); bm=bmesh.new(); bm.from_mesh(mid.data); bmesh.ops.triangulate(bm,faces=bm.faces[:]); bm.verts.ensure_lookup_table()
    print('fused',len(bm.faces))
    idx=np.array([kd.find(v.co)[1] for v in bm.verts]); mp=paint[idx]; ml=lum[idx]; ms=sat[idx]; mc=np.array([v.co[:] for v in bm.verts])
    # ---- press the steel buttons and ear plates flat onto the shell
    steel=(~mp)&(ml>.42)&(ms<.45)&((mc[:,2]>.45)|(mc[:,1]>.05)|(abs(mc[:,0])>.40))
    rubber=(~mp)&(ml<.36)
    adj=[[e.other_vert(v).index for e in v.link_edges] for v in bm.verts]
    grow=steel.copy()
    for _ in range(2):
        for i in np.nonzero(grow.copy())[0]:
            for j in adj[i]:
                if not rubber[j]: grow[j]=True
    seen=np.zeros(len(mc),bool); nb=0
    for s0 in np.nonzero(grow)[0]:
        if seen[s0]: continue
        st=[s0]; seen[s0]=True; g=[]
        while st:
            i=st.pop(); g.append(i)
            for j in adj[i]:
                if grow[j] and not seen[j]: seen[j]=True; st.append(j)
        if len(g)<12: continue
        P=mc[g]; ctr=P.mean(0); R=np.linalg.norm(P-ctr,axis=1).max()
        near=(np.linalg.norm(mc-ctr,axis=1)<R*1.7)&mp&~grow
        if near.sum()<40: continue
        Q=mc[near]; q0=Q.mean(0); _,_,Vt=np.linalg.svd(Q-q0,full_matrices=False)
        def basis(A):
            l=(A-ctr)@Vt.T; a,b=l[:,0]/R,l[:,1]/R; return np.c_[np.ones(len(l)),a,b,a*a,a*b,b*b],l
        B,l=basis(Q); k,*_=np.linalg.lstsq(B,l[:,2],rcond=None); B,l=basis(P); l[:,2]=B@k; new=l@Vt+ctr
        for i,p in zip(g,new): bm.verts[i].co=p
        nb+=1
    print('flattened',nb)
    # ---- drop what nobody can see
    bm.faces.ensure_lookup_table(); bvh=BVHTree.FromBMesh(bm)
    dirs=[]
    for i in range(90):
        zz=1-2*(i+.5)/90; r=math.sqrt(1-zz*zz); a=i*2.399963; 
        if zz>-.45: dirs.append(Vector((r*math.cos(a),r*math.sin(a),zz)))
    vis=np.zeros(len(bm.faces),bool)
    for f in bm.faces:
        p=f.calc_center_median(); no=f.normal
        for d in dirs:
            if no.dot(d)>.12 and bvh.ray_cast(p+no*.0015+d*.0005,d,5)[0] is None: vis[f.index]=True; break
    g=vis.copy()
    for _ in range(2):
        for i in np.nonzero(g.copy())[0]:
            for e in bm.faces[i].edges:
                for f in e.link_faces: g[f.index]=True
    print('visible',vis.mean())
    bmesh.ops.delete(bm,geom=[f for f in bm.faces if not g[f.index]],context='FACES')
    # drop crumbs
    bm.faces.ensure_lookup_table(); bm.faces.index_update(); done=set(); dead=[]
    for f in bm.faces:
        if f.index in done: continue
        st=[f]; done.add(f.index); gr=[]
        while st:
            q=st.pop(); gr.append(q)
            for e in q.edges:
                for h in e.link_faces:
                    if h.index not in done: done.add(h.index); st.append(h)
        if sum(q.calc_area() for q in gr)<.004: dead+=gr
    bmesh.ops.delete(bm,geom=dead,context='FACES')
    bmesh.ops.delete(bm,geom=[v for v in bm.verts if not v.link_faces],context='VERTS')
    # the closed-off cut goes again
    bm.normal_update()
    bmesh.ops.delete(bm,geom=[f for f in bm.faces if f.normal.z<-.75 and abs(f.calc_center_median().z-cut_z(f.calc_center_median().y))<.022],context='FACES')
    bmesh.ops.delete(bm,geom=[v for v in bm.verts if not v.link_faces],context='VERTS')
    # ---- split into classes so each gets its own triangle budget
    bm.verts.index_update(); bm.verts.ensure_lookup_table()
    idx=[kd.find(v.co)[1] for v in bm.verts]
    skin=np.array([(not paint[i]) and lum[i]>.3 and sat[i]>.38 for i in idx]); mc=np.array([v.co[:] for v in bm.verts])
    eyes=np.array([(abs(p[0])<.24 and p[1]<-.15 and .02<p[2]<.38) for p in mc])
    skin|=eyes&np.array([lum[i]>.3 for i in idx]); skin&=(abs(mc[:,0])<.3)&(mc[:,2]<.5)
    hair=np.array([(not paint[i]) and lum[i]<.16 for i in idx])&~skin
    bm.to_mesh(mid.data); bm.free(); me=mid.data
    print('left',len(me.polygons),'skin',skin.mean(),'hair',hair.mean())
    bpy.context.view_layer.objects.active=mid
    for o in bpy.data.objects: o.select_set(o==mid)
    g=mid.vertex_groups.new(name='w')
    w=1-np.where(skin,T_SKIN,np.where(hair,T_HAIR,T_SHELL))/100
    neckv=mc[:,2]<cut_z(mc[:,1])+.077; w[neckv]=.93
    mic=(mc[:,1]<-.33)&(mc[:,2]<.06)&(mc[:,0]>.05)&hair; w[mic]=.35; print('mic',mic.sum())
    w=np.round(w,3)
    for val in np.unique(w): g.add(np.nonzero(w==val)[0].tolist(),float(val),'REPLACE')
    total=TRIANGLES
    while len(me.polygons)>total*1.02:
        q=mid.modifiers.new('d','DECIMATE'); q.ratio=max(total/len(me.polygons),.12); q.vertex_group='w'; q.vertex_group_factor=1; q.use_collapse_triangulate=True
        before=len(me.polygons); bpy.ops.object.modifier_apply(modifier='d'); me=mid.data
        if len(me.polygons)>=before: break
    print('LOW',len(me.polygons),len(me.vertices))
    bpy.ops.wm.save_as_mainfile(filepath=S+'head_low.blend')


def bake():
    """Unwrap with the face in one piece, then bake."""
    bpy.ops.wm.open_mainfile(filepath=S+'head_low.blend')
    hi=bpy.data.objects['High']; low=bpy.data.objects['Mid']; low.name='DriverHead'
    s=bpy.context.scene; bpy.context.view_layer.objects.active=low
    for o in bpy.data.objects: o.select_set(o==low)
    hi.select_set(False)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.delete_loose(); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(72),island_margin=.004,area_weight=.4)
    bpy.ops.object.mode_set(mode='OBJECT')
    # the face is one piece, seen from the front
    bm=bmesh.new(); bm.from_mesh(low.data); L=bm.loops.layers.uv.active; bv=BVHTree.FromBMesh(bm); FR=Vector((0,-1,0))
    def seenf(f):
        c=f.calc_center_median()
        return all(bv.ray_cast(c.lerp(v.co,.85)+f.normal*.001+FR*.002,FR,3)[0] is None for v in f.verts) and bv.ray_cast(c+FR*.002,FR,3)[0] is None
    front={f for f in bm.faces if f.normal.y<-.22 and abs(f.calc_center_median().x)<.27 and -.14<f.calc_center_median().z<.47 and f.calc_center_median().y<-.08 and seenf(f)}
    for f in front:
        for l in f.loops: l[L].uv=(l.vert.co.x*.55+7,l.vert.co.z*.55+7)
    print('front',len(front))
    face=set(); 
    _v=np.load(S+'v.npz'); _c=_v['c'][::4]; _p=_v['co'][::4]; kd=KDTree(len(_p))
    for i,q in enumerate(_p): kd.insert(q,i)
    kd.balance()
    def HAIR(c): return _c[kd.find(c)[1]].max()<.2
    def isl(f0):
        st=[f0]; out={f0}
        while st:
            f=st.pop()
            for l in f.loops:
                for r in l.link_loop_radial_next,:
                    g=r.face
                    if g in out or g==f: continue
                    a=(l[L].uv,l.link_loop_next[L].uv); b=(r.link_loop_next[L].uv,r[L].uv)
                    if (a[0]-b[0]).length<1e-5 and (a[1]-b[1]).length<1e-5: out.add(g); st.append(g)
        return out
    seen=set(); n=0
    for f in bm.faces:
        if f in seen: continue
        i=isl(f); seen|=i; n+=1
        ar=sum(q.calc_area() for q in i); fr=sum(q.calc_area() for q in i if abs(q.calc_center_median().x)<.24 and q.calc_center_median().y<-.12 and -.1<q.calc_center_median().z<.42)
        if i&front:
            for q in i:
                for l in q.loops: l[L].uv=(l[L].uv-Vector((7,7)))*2.2+Vector((7,7))
        elif fr>ar*.6:
            for q in i:
                for l in q.loops: l[L].uv*=1.1
        elif abs(sum(HAIR(q.calc_center_median()) for q in i))>len(i)*.6:
            for q in i:
                for l in q.loops: l[L].uv*=.45
    print('islands',n)
    bm.to_mesh(low.data); bm.free()
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.pack_islands(rotate=True,margin=.006); bpy.ops.object.mode_set(mode='OBJECT')
    low.data.shade_smooth()
    # bakes
    N=1024
    s.render.engine='CYCLES'; s.cycles.device='CPU'; s.cycles.samples=4; s.view_settings.view_transform='Raw'
    b=s.render.bake; b.use_selected_to_active=True; b.cage_extrusion=.035; b.max_ray_distance=.09; b.margin=12
    def mat(o,name): 
        m=bpy.data.materials.new(name); m.use_nodes=True; o.data.materials.clear(); o.data.materials.append(m); m.node_tree.nodes.clear(); return m.node_tree
    nt=mat(hi,'H'); at=nt.nodes.new('ShaderNodeVertexColor'); at.layer_name='Clean'; em=nt.nodes.new('ShaderNodeEmission'); ou=nt.nodes.new('ShaderNodeOutputMaterial'); nt.links.new(em.outputs[0],ou.inputs[0])
    nl=mat(low,'L'); im=nl.nodes.new('ShaderNodeTexImage'); nl.nodes.active=im
    hi.hide_render=False; hi.select_set(True); low.select_set(True); bpy.context.view_layer.objects.active=low
    res={}
    for nm,sock in (('col','Color'),('mask','Alpha')):
        i=bpy.data.images.new(nm,N,N,float_buffer=True); i.colorspace_settings.name='Non-Color'; im.image=i
        nt.links.new(at.outputs[sock],em.inputs[0]); bpy.ops.object.bake(type='EMIT')
        a=np.empty(N*N*4,np.float32); i.pixels.foreach_get(a); res[nm]=a.reshape(N,N,4)
    print('baked')
    np.savez(S+'bake.npz',col=res['col'],mask=res['mask'])
    out=np.clip(np.dstack([res['col'][:,:,:3],res['mask'][:,:,0]]),0,1)
    np.save(S+'tex.npy',(out[::-1]*255+.5).astype(np.uint8))
    # a plain tube runs on down from inside the neck into the suit
    bm=bmesh.new(); bm.from_mesh(low.data); L=bm.loops.layers.uv.active
    SK=min((l for f in bm.faces for l in f.loops),key=lambda l:(l.vert.co-Vector((0,-.2,-.13))).length)
    SK=SK[L].uv.lerp(sum((q[L].uv for q in SK.face.loops),Vector((0,0)))/3,.5)
    P=np.array([v.co[:] for v in bm.verts]); P=P[(P[:,2]<cut_z(P[:,1])+.067)&(abs(P[:,0])<.24)&(np.hypot(P[:,0],P[:,1])<.26)]
    cy=(P[:,1].min()+P[:,1].max())/2; rx=(P[:,0].max()-P[:,0].min())/2*.94; ry=(P[:,1].max()-P[:,1].min())/2*.94; print('neck',cy,rx,ry)
    # Narrower at the foot, so it stays inside the collar when the head turns.
    ring=lambda dz,wide:[bm.verts.new((math.sin(a)*rx*wide,cy-math.cos(a)*ry*wide,cut_z(cy-math.cos(a)*ry*wide)+dz)) for a in [k*math.pi/5 for k in range(10)]]
    A,B=ring(.03,1),ring(-.17,.7)
    for k in range(10):
        f=bm.faces.new((B[k],B[(k+1)%10],A[(k+1)%10],A[k])); f.smooth=True
        for q in f.loops: q[L].uv=SK
    bmesh.ops.triangulate(bm,faces=bm.faces[:]); bm.to_mesh(low.data); bm.free()
    print('FINAL',len(low.data.polygons),len(low.data.vertices))
    for u in list(low.data.uv_layers): u.name='UVMap'
    bpy.data.objects.remove(hi); bpy.data.orphans_purge(do_recursive=True)
    bpy.ops.wm.save_as_mainfile(filepath=S+'head_baked.blend')


def export():
    """Fill the background, halve to 512 px, save."""
    bpy.ops.wm.open_mainfile(filepath=S+'head_baked.blend'); o=bpy.data.objects['DriverHead']
    a=np.load(S+'tex.npy').astype(np.float64)/255
    # grow every island outward over the empty background so mipmaps don't pull black in
    hole=(a.sum(2)==0)
    while hole.any():
        n=np.zeros(a.shape); w=np.zeros(hole.shape)
        for dy,dx in ((0,1),(0,-1),(1,0),(-1,0)):
            k=np.roll(~hole,(dy,dx),(0,1)); n+=np.roll(a,(dy,dx),(0,1))*k[:,:,None]; w+=k
        f=hole&(w>0); a[f]=n[f]/w[f][:,None]; hole&=~f
    lin=a.copy(); r=a[:,:,:3]; lin[:,:,:3]=np.where(r<=.04045,r/12.92,((r+.055)/1.055)**2.4)
    lin=(lin[::2,::2]+lin[1::2,::2]+lin[::2,1::2]+lin[1::2,1::2])/4; r=lin[:,:,:3]
    lin[:,:,:3]=np.where(r<=.0031308,r*12.92,1.055*np.maximum(r,0)**(1/2.4)-.055)
    i=bpy.data.images.new('driver_head',512,512,alpha=True); i.alpha_mode='CHANNEL_PACKED'; i.pixels.foreach_set(lin[::-1].astype(np.float32).ravel()); i.update()
    i.filepath_raw=S+'driver_head.png'; i.file_format='PNG'; i.save()
    i=bpy.data.images.load(S+'driver_head.png'); i.alpha_mode='CHANNEL_PACKED'
    o.data.materials.clear(); m=bpy.data.materials.new('DriverHead'); m.use_nodes=True; o.data.materials.append(m)
    n=m.node_tree.nodes.new('ShaderNodeTexImage'); n.image=i; m.node_tree.links.new(n.outputs[0],m.node_tree.nodes['Principled BSDF'].inputs['Base Color'])
    for k in list(o.data.color_attributes): o.data.color_attributes.remove(k)
    o.vertex_groups.clear()
    for q in bpy.data.objects: q.select_set(q==o)
    bpy.ops.export_scene.gltf(filepath=TARGET,use_selection=True,export_format='GLB',export_tangents=False)


for step in (cut, read_colors, find_paint, thin, bake, export):
    step()
print('DONE', TARGET)
