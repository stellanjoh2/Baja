# Builds public/models/hen.glb from the two Meshy hens: thins them, bakes one texture for both, and makes the rig and 8 clips.
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P scripts/hen_blender.py [-- views]
# In:  originals/hen/meshy/henrietta.glb (wings folded, for the ground) and cheerful_hen.glb (wings open, for the air).
# Out: one skeleton with two meshes, HenStand and HenFly. src/hens.js shows one of them at a time.
# "views" also writes test pictures. Everything but the model goes to originals/hen/, which is not in git.
# Units: a hen is 1.075 tall while it is built, and S makes that 0.61 m. Z up, she faces -Y.
import bpy, bmesh, json, math, numpy as np, os, struct, sys
from mathutils import Vector, Quaternion, Euler, Matrix
from mathutils.bvhtree import BVHTree
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT=os.path.join(ROOT,'originals','hen');CACHE=os.path.join(OUT,'cache');os.makedirs(CACHE,exist_ok=True)
S=0.57; N=512; TALL=1.075
VIEWS='views' in sys.argv
# half: triangles in one half of the hen, without the eye. y: moves her legs to y .02. head: how far the head stands off
# the middle, sideways. eye: middle x, z and half width, height, seen from the front.
# face: the front of the head is where y is below this.
HENS=dict(
 henrietta=dict(name='HenStand',half=280,y=.111,head=.015,comb=.005,eye=(.0725,.911,.036,.046),face=-.125),
 cheerful_hen=dict(name='HenFly',half=285,y=.089,head=.018,comb=-.014,eye=(.0640,.908,.0325,.047),face=-.226))
def ss(a,b,x): t=np.clip((x-a)/(b-a),0,1);return t*t*(3-2*t)
def reset(): bpy.ops.wm.read_factory_settings(use_empty=True)
def tris(me):
    me.calc_loop_triangles();return np.array([v.co[:] for v in me.vertices]),np.array([t.vertices[:] for t in me.loop_triangles])
def decimated(P,F,count,weight=None):
    me=bpy.data.meshes.new('d');me.from_pydata(P,[],F);ob=bpy.data.objects.new('d',me);bpy.context.scene.collection.objects.link(ob)
    m=ob.modifiers.new('d','DECIMATE');m.ratio=min(1,count/len(F))
    if weight is not None:
        g=ob.vertex_groups.new(name='w')
        for i,w in enumerate(weight): g.add([i],float(w),'REPLACE')
        m.vertex_group='w';m.vertex_group_factor=1
    e=ob.evaluated_get(bpy.context.evaluated_depsgraph_get());r=tris(e.to_mesh());bpy.data.objects.remove(ob);return r

# ---- the Meshy file as plain arrays, straightened, with a color per point. Slow, so kept in originals/hen/cache.
def load(key):
    h=HENS[key];path=os.path.join(CACHE,key+'.npz')
    if os.path.exists(path): d=np.load(path);return {k:d[k] for k in d}
    reset();bpy.ops.import_scene.gltf(filepath=os.path.join(OUT,'meshy',key+'.glb'))
    ob=next(o for o in bpy.data.objects if o.type=='MESH');me=ob.data
    P=np.empty(len(me.vertices)*3);me.vertices.foreach_get('co',P);M=np.array(ob.matrix_world);P=P.reshape(-1,3)@M[:3,:3].T+M[:3,3]
    F=np.empty(len(me.loops),int);me.loops.foreach_get('vertex_index',F);U=np.empty(len(F)*2);me.uv_layers[0].data.foreach_get('uv',U)
    im=next(i for i in bpy.data.images if i.name=='Image_0');im.scale(2048,2048);T=np.empty(2048*2048*4,'f4');im.pixels.foreach_get(T);T=T.reshape(2048,2048,4)[...,:3]*255
    lo,hi=P[:,2].min(),P[:,2].max();P*=TALL/(hi-lo);P[:,2]-=P[:,2].min();P[:,1]+=h['y']
    Q,inv=np.unique(np.round(P,6),axis=0,return_inverse=True);G=inv.ravel()[F]
    uv=np.clip((U.reshape(-1,2)*2048).astype(int),0,2047);C=np.zeros((len(Q),3));C[G]=T[uv[:,1],uv[:,0]]
    G=G.reshape(-1,3);G=G[(G[:,0]!=G[:,1])&(G[:,1]!=G[:,2])&(G[:,0]!=G[:,2])]
    x,y,z=Q.T;red=(C[:,0]>110)&(C[:,1]<.45*C[:,0])
    Q[:,0]-=h['head']*ss(.6,.8,z)*(1-ss(.2,.35,y))
    Q[red&(z>.95),0]-=h['comb']
    p,f=decimated(Q,G,40000)
    tree=BVHTree.FromPolygons(p.tolist(),f.tolist())
    # Shade in creases, from rays around each point.
    nrm=np.zeros_like(p);fn=np.cross(p[f[:,1]]-p[f[:,0]],p[f[:,2]]-p[f[:,0]])
    for k in range(3): np.add.at(nrm,f[:,k],fn)
    nrm/=np.linalg.norm(nrm,axis=1,keepdims=True)+1e-12
    rng=np.random.default_rng(1);D=rng.normal(size=(40,3));D/=np.linalg.norm(D,axis=1,keepdims=True)
    ao=np.zeros(len(p))
    for i,(q,n) in enumerate(zip(p,nrm)):
        d=D+n*1.02;d/=np.linalg.norm(d,axis=1,keepdims=True);o=Vector(q+n*.003)
        ao[i]=sum(tree.ray_cast(o,Vector(v),.3)[0] is None for v in d)/len(d)
    d=dict(P=Q,F=G,C=C,p=p,f=f,ao=ao);np.savez(path,**d);return d

KEEP=.75
# 1 on the comb, wattles and beak, which keep more triangles than their size would give them.
def red(near,d,p):
    c=np.array([d['C'][d['F'][near.find_nearest(Vector(q))[2]]].mean(0) for q in p]);return ((c[:,2]<.5*c[:,0])&(p[:,2]>.7)).astype(float)
# ---- one thinned half, x>=0, mirrored later, so both sides share their texture
def half(key,d):
    p,f=d['p'].copy(),d['f'];h=HENS[key]
    # Lashes, brows and eyes stick out. They end up in the texture, so smooth the shape under them.
    near=BVHTree.FromPolygons(d['P'].tolist(),d['F'].tolist())
    col=np.array([d['C'][d['F'][near.find_nearest(Vector(q))[2]]].mean(0) for q in p])
    ex,ez,rx,rz=h['eye'];x,y,z=p.T
    face=(z>.84)&(z<1.0)&(y<.02)
    soft=face&((col.max(1)<110)|(((abs(x)-ex)/(rx*1.2))**2+((z-ez)/(rz*1.2))**2<1))&~((col[:,0]>150)&(col[:,2]<90))
    E=np.concatenate([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]]);
    for _ in range(2):
        g=soft.copy();np.logical_or.at(g,E[:,0],soft[E[:,1]]);np.logical_or.at(g,E[:,1],soft[E[:,0]]);soft=g&~((col[:,0]>150)&(col[:,2]<90))
    for _ in range(150):
        s=np.zeros_like(p);c=np.zeros(len(p));np.add.at(s,E[:,0],p[E[:,1]]);np.add.at(c,E[:,0],1);np.add.at(s,E[:,1],p[E[:,0]]);np.add.at(c,E[:,1],1)
        p[soft]=(s/c[:,None])[soft]
    bm=bmesh.new();vs=[bm.verts.new(q) for q in p]
    for t in f: 
        try: bm.faces.new([vs[i] for i in t])
        except ValueError: pass
    bmesh.ops.bisect_plane(bm,geom=bm.verts[:]+bm.edges[:]+bm.faces[:],dist=1e-6,plane_co=(0,0,0),plane_no=(1,0,0),clear_inner=True)
    bmesh.ops.triangulate(bm,faces=bm.faces[:]);me=bpy.data.meshes.new('t');bm.to_mesh(me);bm.free();p,f=tris(me)
    q,g=decimated(p,f,h['half'],1-KEEP*ss(.0,1,np.clip(red(near,d,p),0,1)))
    edge={};[edge.__setitem__(tuple(sorted(e)),edge.get(tuple(sorted(e)),0)+1) for t in g for e in ((t[0],t[1]),(t[1],t[2]),(t[2],t[0]))]
    rim={i for e,c in edge.items() if c==1 for i in e}
    for i in rim: q[i,0]=0
    q[:,0]=np.maximum(q[:,0],0)
    return q,g,near
# The eye is a loose shallow dome over the head, so it can blink: a middle point and a ring, laid on the Meshy hen's own eye.
RING=10
def eye(key,near):
    ex,ez,rx,rz=HENS[key]['eye'];tilt=.10
    pts=[(0,0)]+[(math.cos(a),math.sin(a)) for a in (2*math.pi*k/RING for k in range(RING))];out=[]
    for k,(a,b) in enumerate(pts):
        x=ex+a*rx-b*rz*tilt;z=ez+b*rz;hit=near.ray_cast(Vector((x,-1,z)),Vector((0,1,0)));n=Vector((x*4,-.6,(z-ez)*3)).normalized()
        out.append(hit[0]+n*(.009 if k==0 else .0035))
    return np.array(out),np.array([(0,1+k,1+(k+1)%RING) for k in range(RING)])

# ---- both halves and eyes in one object, for one shared set of texture coordinates
data={k:load(k) for k in HENS};reset()
parts=[];V=[];F=[]
for key in HENS:
    q,g,near=half(key,data[key]);e,eg=eye(key,near)
    for kind,(p,f) in (('hen',(q,g)),('eye',(e,eg))):
        a=np.cross(p[f[:,1]]-p[f[:,0]],p[f[:,2]]-p[f[:,0]])
        if kind=='eye' and a[:,1].mean()>0: f=f[:,::-1]
        parts.append(dict(key=key,kind=kind,near=near,p=p,f=f,v0=len(V),f0=len(F)));F+=(f+len(V)).tolist();V+=p.tolist()
me=bpy.data.meshes.new('uv');me.from_pydata(V,[],F);ob=bpy.data.objects.new('uv',me);bpy.context.scene.collection.objects.link(ob)
bpy.context.view_layer.objects.active=ob;ob.select_set(True)
bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.ops.uv.smart_project(angle_limit=math.radians(62),island_margin=0,area_weight=.3)
bm=bmesh.from_edit_mesh(me);L=bm.loops.layers.uv.active;bm.faces.ensure_lookup_table()
eyes={i for t in parts if t['kind']=='eye' for i in range(t['f0'],t['f0']+len(t['f']))}
seen=set();islands=0
for f0 in bm.faces:
    if f0 in seen: continue
    todo=[f0];isle=[];seen.add(f0)
    while todo:
        f=todo.pop();isle.append(f)
        for l in f.loops:
            for m in l.edge.link_loops:
                if m.face in seen: continue
                a={l.vert:l[L].uv,l.link_loop_next.vert:l.link_loop_next[L].uv}
                if (m[L].uv-a[m.vert]).length<1e-5 and (m.link_loop_next[L].uv-a[m.link_loop_next.vert]).length<1e-5: seen.add(m.face);todo.append(m.face)
    c=sum((f.calc_center_median()*f.calc_area() for f in isle),Vector())/sum(f.calc_area() for f in isle)
    # The face gets the sharpest texture, the belly and the soles the coarsest.
    k=2.6 if isle[0].index in eyes else 1.9 if c.z>.8 and c.y<-.12 else 1.35 if c.z>.75 and c.y<.15 else .7 if c.z<.3 else 1
    islands+=1
    for f in isle:
        for l in f.loops: l[L].uv*=k
bmesh.update_edit_mesh(me)
bpy.ops.uv.select_all(action='SELECT');bpy.ops.uv.pack_islands(rotate=True,scale=True,margin_method='FRACTION',margin=.004,shape_method='CONCAVE')
bpy.ops.object.mode_set(mode='OBJECT')
UV=np.array([d.uv[:] for d in me.uv_layers[0].data]).reshape(-1,3,2)
print('ISLANDS',islands,'UV',UV.min().round(3),UV.max().round(3))

# ---- texture: for every texel, look up the Meshy hen's color there
WHITE=dict(f=(247,222,207),t=(253,234,220));RED=dict(f=(228,52,33),t=(215,50,33));ORANGE=dict(f=(235,144,14),t=(249,156,11))
def match(c):    # Cheerful Hen is a little pinker than Henrietta: bring her colors to Henrietta's
    g=lambda k:np.array(k['t'])/np.array(k['f']);sat=(c.max(-1)-c.min(-1))/np.maximum(c.max(-1),1)
    o=ss(.3,.5,c[...,1]/np.maximum(c[...,0],1))[...,None];t=ss(.3,.6,sat)[...,None]
    return np.clip(c*(g(WHITE)*(1-t)+(g(RED)*(1-o)+g(ORANGE)*o)*t),0,255)
SHADE=np.array([.80,.60,.47])
def bake():
    B=N*2;img=np.zeros((B,B,3));done=np.zeros((B,B),bool)
    for t in parts:
        d=data[t['key']];near=t['near'];low=BVHTree.FromPolygons(d['p'].tolist(),d['f'].tolist());ex,ez,rx,rz=HENS[t['key']]['eye']
        p,f=t['p'],t['f'];fn=np.cross(p[f[:,1]]-p[f[:,0]],p[f[:,2]]-p[f[:,0]]);vn=np.zeros_like(p)
        for k in range(3): np.add.at(vn,f[:,k],fn)
        vn[p[:,0]==0,0]=0;vn/=np.linalg.norm(vn,axis=1,keepdims=True)+1e-12
        for i,tri in enumerate(f):
            q=UV[t['f0']+i]*B;lo=np.clip(np.floor(q.min(0)).astype(int)-1,0,B-1);hi=np.clip(np.ceil(q.max(0)).astype(int)+1,0,B)
            a=q[1]-q[0];b=q[2]-q[0];den=a[0]*b[1]-a[1]*b[0]
            if abs(den)<1e-9: continue
            for Y in range(lo[1],hi[1]):
                for X in range(lo[0],hi[0]):
                    dx,dy=X+.5-q[0,0],Y+.5-q[0,1];u=(dx*b[1]-dy*b[0])/den;v=(dy*a[0]-dx*a[1])/den
                    if u<-.02 or v<-.02 or u+v>1.02: continue
                    P=Vector((1-u-v)*p[tri[0]]+u*p[tri[1]]+v*p[tri[2]]);n=Vector((1-u-v)*vn[tri[0]]+u*vn[tri[1]]+v*vn[tri[2]]).normalized()
                    img[Y,X]=look(d,near,low,P,n,t['kind']);done[Y,X]=True
                    if t['kind']=='hen' and P.y<HENS[t['key']]['face'] and ((P.x-ex+(P.z-ez)*.1)/(rx*1.04))**2+((P.z-ez)/(rz*1.04))**2<1: img[Y,X]=LID
    return img,done
LID=np.array([243,213,194.])
def color(d,at,i):
    a,b,c=d['P'][d['F'][i]];v0,v1,v2=b-a,c-a,np.array(at)-a;d00,d01,d11,d20,d21=v0@v0,v0@v1,v1@v1,v2@v0,v2@v1;m=d00*d11-d01*d01
    if abs(m)<1e-18: return d['C'][d['F'][i]].mean(0)
    v=(d11*d20-d01*d21)/m;w=(d00*d21-d01*d20)/m;return np.clip(np.array([1-v-w,v,w]),0,1)@d['C'][d['F'][i]]
def look(d,near,low,P,n,kind):
    head=P.z>.84 and P.y<.02;D=.05 if head else .035
    o=P+n*D;gone=0;best=None
    for _ in range(4):
        at,hn,i,far=near.ray_cast(o,-n,2*D-gone)
        if at is None: break
        gone+=far+1e-4;o=at-n*1e-4
        if hn.dot(n)<.1: continue
        c=color(d,at,i)
        if head and kind=='hen' and P.z>.95 and c.max()<90: best=(0,c,at);break       # brows
        if best is None or abs(gone-D)<best[0]: best=(abs(gone-D),c,at)
    if best is None: at,_,i,_=near.find_nearest(P);best=(0,color(d,at,i),at)
    c=best[1];fly=d is data['cheerful_hen'];h=HENS['cheerful_hen' if fly else 'henrietta']
    # Lashes stand off the head, so they are drawn on it as seen from the front.
    if kind=='hen' and P.y<h['face'] and .87<P.z<.955 and P.x>h['eye'][0]:
        v=Vector((.45,-1,0)).normalized();at,_,i,_=near.ray_cast(P+v*.1,-v,.11)
        if at is not None:
            k=color(d,at,i)
            if k.max()<90: return k
    # The gaps between the comb's lobes are bridged by few triangles: red there too.
    if P.z>1.0 and abs(n.z)<.75 and P.x<.032 and c[2]>.45*c[0]: return np.array([190,42,28.])
    if fly: c=match(c)
    if kind=='eye': return c
    at,_,i,_=low.find_nearest(best[2]);k=float(ss(.0,.8,d['ao'][d['f'][i]].mean()))
    return c*(SHADE+(1-SHADE)*k)
img,done=bake()
for _ in range(10):      # bleed past the edges
    s=np.zeros_like(img);c=np.zeros(done.shape)
    for ax,sh in ((0,1),(0,-1),(1,1),(1,-1)): s+=np.roll(img*done[...,None],sh,ax);c+=np.roll(done,sh,ax)
    m=~done&(c>0);img[m]=s[m]/c[m][:,None];done|=m
img[~done]=(250,232,218)
img=img.reshape(N,2,N,2,3).mean((1,3))
im=bpy.data.images.new('hen_texture',N,N);px=np.ones((N,N,4),'f4');px[...,:3]=(img/255).round(4);im.pixels.foreach_set(px.ravel());im.filepath_raw=os.path.join(OUT,'hen_texture.png');im.file_format='PNG';im.save()

# ---- rig: every bone points up, so its local axes equal glTF world axes (X left, Y up, Z forward)
reset();sc=bpy.context.scene
BN={'Root':(None,(0,0,0)),'Body':('Root',(0,.02,.42)),'Neck':('Body',(0,-.10,.64)),'Head':('Neck',(0,-.11,.79)),'Beak':('Head',(0,-.19,.85)),'Comb':('Head',(0,-.09,.965)),'Wattles':('Head',(0,-.25,.83)),
'EyeL':('Head',(.071,-.20,.91)),'EyeR':('Head',(-.071,-.20,.91)),'Tail':('Body',(0,.35,.58)),'WingL':('Body',(.23,-.12,.58)),'WingTipL':('WingL',(.44,-.12,.66)),'WingR':('Body',(-.23,-.12,.58)),'WingTipR':('WingR',(-.44,-.12,.66)),
'FoldL':('Body',(.21,-.12,.60)),'FoldR':('Body',(-.21,-.12,.60)),
'LegL':('Root',(.13,.02,.28)),'FootL':('LegL',(.13,.02,.05)),'LegR':('Root',(-.13,.02,.28)),'FootR':('LegR',(-.13,.02,.05))}
ar=bpy.data.objects.new('Hen',bpy.data.armatures.new('HenRig'));sc.collection.objects.link(ar);bpy.context.view_layer.objects.active=ar;bpy.ops.object.mode_set(mode='EDIT')
for n,(pa,p) in BN.items():
    b=ar.data.edit_bones.new(n);b.head=Vector(p)*S;b.tail=b.head+Vector((0,0,.05));b.roll=0
    if pa:b.parent=ar.data.edit_bones[pa]
bpy.ops.object.mode_set(mode='OBJECT')
def weights(key,p,c):      # for a point on the left side
    x,y,z=p;red=c[1]<.45*c[0] and c[2]<.45*c[0];orange=c[2]<.5*c[0] and not red
    if red and z>.955: return {'Comb':1}
    if red and .7<z<.86 and y<-.2 and not (key=='cheerful_hen' and z>.81): return {'Wattles':1}
    if z>.7 and orange or (red and z>.7): return {'Beak':1} if key=='cheerful_hen' and z<.845 and y<-.22 else {'Head':1}
    w={}
    front=float(1-ss(.10,.2,y));head=front*float(ss(.74,.84,z));neck=front*float(ss(.57,.70,z))-head
    tail=float(ss(.29,.40,y)*ss(.47,.58,z));leg=float(1-ss(.20,.33,z))*float(ss(.02,.07,x));foot=float(1-ss(.04,.09,z))
    if key=='cheerful_hen':
        if .3<z and x>.18 and y<.1:
            wing=float(ss(.19,.29,x));tip=float(ss(.36,.52,x));return {'WingL':wing*(1-tip),'WingTipL':tip,'Body':1-wing}
    elif .3<z<.66 and x>.2: w['FoldL']=float(ss(.2,.27,x))*float(ss(.3,.4,z))
    w['Head']=head;w['Neck']=max(0,neck);w['Tail']=tail;w['FootL']=foot;w['LegL']=max(0,leg-foot)
    w={n:k for n,k in w.items() if k>.01};s=sum(w.values())
    if s>1: w={n:k/s for n,k in w.items()}
    elif s<.99: w['Body']=1-s
    return w
mt=bpy.data.materials.new('HenMat');mt.use_nodes=True;nt=mt.node_tree;bs=next(n for n in nt.nodes if n.type=='BSDF_PRINCIPLED');tx=nt.nodes.new('ShaderNodeTexImage');tx.image=bpy.data.images.load(os.path.join(OUT,'hen_texture.png'));tx.image.pack()
nt.links.new(tx.outputs[0],bs.inputs['Base Color']);bs.inputs['Roughness'].default_value=.85;bs.inputs['Metallic'].default_value=0;mt.use_backface_culling=True
swap=lambda n:n[:-1]+'R' if n[-1]=='L' and n[:-1] in ('Wing','WingTip','Fold','Leg','Foot','Eye') else n
hens={}
for key,h in HENS.items():
    vs=[];fs=[];uv=[];wt=[]
    for t in parts:
        if t['key']!=key: continue
        d=data[key];n0=len(vs);p,f=t['p'],t['f'];uvs=UV[t['f0']:t['f0']+len(f)]
        w=[{'EyeL':1}]*len(p) if t['kind']=='eye' else [weights(key,q,d['C'][d['F'][t['near'].find_nearest(Vector(q))[2]]].mean(0)) for q in p]
        other=[];
        for i,q in enumerate(p): vs.append(q);wt.append(w[i])
        for i,q in enumerate(p):
            if q[0]==0: other.append(n0+i);continue
            other.append(len(vs));vs.append(q*[-1,1,1]);wt.append({swap(n):k for n,k in w[i].items()})
        for i in range(len(p)):
            if p[i][0]==0: wt[n0+i]={n:k for n,k in wt[n0+i].items() if swap(n)==n} or {'Body':1}
        for tri,u in zip(f,uvs):
            fs.append([n0+i for i in tri]);uv.append(u);m=[other[i] for i in tri][::-1]
            if len(set(m)|set(fs[-1]))>3: fs.append(m);uv.append(u[::-1])
    me=bpy.data.meshes.new(h['name']);me.from_pydata([Vector(q)*S for q in vs],[],fs);ul=me.uv_layers.new(name='UVMap')
    for p,u in zip(me.polygons,uv):
        p.use_smooth=True
        for l,q in zip(p.loop_indices,u): ul.data[l].uv=q
    bm=bmesh.new();bm.from_mesh(me)
    for e in bm.edges: e.smooth=e.calc_face_angle(0)<math.radians(75)
    bm.to_mesh(me);bm.free()
    me.materials.append(mt);ob=bpy.data.objects.new(h['name'],me);sc.collection.objects.link(ob);hens[h['name']]=ob
    for n in BN: ob.vertex_groups.new(name=n)
    for i,w in enumerate(wt):
        s=sum(w.values())
        for n,x in w.items(): ob.vertex_groups[n].add([i],x/s,'REPLACE')
    ob.parent=ar;md=ob.modifiers.new('Rig','ARMATURE');md.object=ar;print('TRIS',h['name'],len(fs),'VERTS',len(vs))
# ---- animation
sc.render.fps=30
def K(t,*k):
    if t<=k[0][0]: return k[0][1]
    for (a,x),(b,y) in zip(k,k[1:]):
        if t<=b: u=(t-a)/(b-a);u=u*u*(3-2*u);return x+(y-x)*u
    return k[-1][1]
pi=math.pi;sn=lambda x:math.sin(2*pi*x)
def base(): return dict(by=0,bz=0,body=(0,0,0),neck=(0,0,0),head=(0,0,0),beak=0,eye=1,tail=(0,0,0),fold=1,flap=0,tip=0,tilt=0,legL=0,legR=0,footL=0,footR=0,splay=0)
def idle(t):
    p=base();b=sn(t/1.5);p['by']=.006*b;p['body']=(.012*b,0,0);p['head']=(K(t,(0,0),(.9,0),(1,.06),(1.9,.06),(2,-.08),(2.8,-.08),(3,0)),K(t,(0,0),(.9,0),(1,.6),(1.9,.6),(2,-.55),(2.8,-.55),(3,0)),K(t,(0,0),(.9,0),(1,.18),(1.9,.18),(2,-.12),(2.8,-.12),(3,0)))
    p['eye']=min(K(t,(.4,1),(.47,.08),(.56,1)),K(t,(2.3,1),(2.37,.08),(2.46,1)));p['tail']=(.05*b,0,.08*sn(t/.3)*K(t,(1.2,0),(1.35,1),(1.7,0)));return p
def peck(t):
    p=base();d=K(t,(0,0),(.3,1),(1.35,1),(1.6,0));h=K(t,(.3,0),(.4,1),(.52,0),(.62,1),(.74,0),(.95,0),(1.03,1),(1.18,0))
    p['body']=(1.08*d+.10*h,0,0);p['bz']=-.05*d;p['by']=-.06*d;p['neck']=(.34*d+.22*h,0,0);p['head']=(-.42*d+.12*h,.25*K(t,(.74,0),(.8,1),(.9,-1),(.95,0)),0);p['beak']=.35*K(t,(.33,0),(.38,1),(.44,0),(.55,0),(.6,1),(.66,0));p['tail']=(.15*d+.1*h,0,0);p['eye']=1-.9*h*.6;return p
def walk(t):
    p=base();u=t/.6;s=sn(u);p['by']=.028*abs(s);p['body']=(.05,.05*s,.11*s);n=K((u*2)%1,(0,-.10),(.3,.34),(1,-.10));p['neck']=(n,0,0);p['head']=(-n*.9,0,-.08*s);p['legL']=.55*sn(u+.25);p['legR']=-.55*sn(u+.25);p['footL']=-p['legL']*.6;p['footR']=-p['legR']*.6;p['tail']=(0,.12*s,0);return p
def alert(t):
    p=base();k=K(t,(0,0),(.1,1.25),(.18,1));p['by']=.03*k;p['body']=(-.16*k,0,0);p['neck']=(-.12*k,0,0);p['head']=(.24*k,K(t,(.15,0),(.2,.5),(.3,-.5),(.37,0)),0);p['eye']=1+.28*k;p['beak']=.45*K(t,(.05,0),(.14,1),(.4,.6));p['fold']=1-.18*k;p['tail']=(.3*k,0,0);return p
def wingf(p,t,per,tilt): a=2*pi*t/per;p['fold']=0;p['tilt']=tilt;p['flap']=-.20+.85*math.cos(a);p['tip']=.55*math.sin(a)
def panic(t):
    p=base();s=sn(t/.4);wingf(p,t,.2,.35);p['by']=.035*abs(s);p['body']=(-.18,.22*s,.16*s);p['neck']=(.1*sn(t/.2),-.3*s,0);p['head']=(.1,-.3*s,.2*s);p['eye']=1.3;p['beak']=.55+.3*sn(t/.2);p['legL']=.95*sn(t/.4+.25);p['legR']=-p['legL'];p['tail']=(.35,.2*s,0);return p
def takeoff(t):
    p=base();c=K(t,(0,0),(.09,1),(.18,0));u=K(t,(.09,0),(.24,1));wingf(p,t,.1333,.35+.55*u);p['fold']=K(t,(0,.5),(.07,0));p['by']=-.06*c+.03*u;p['body']=(.2*c-.42*u,0,0);p['neck']=(.25*u,0,0);p['head']=(.1*u,0,0);p['eye']=1.3;p['beak']=.7;p['legL']=.7*u;p['legR']=.5*u;p['tail']=(.3,0,0);return p
def flight(t):
    p=base();s=sn(t/.6667);wingf(p,t,.1667,.9);p['by']=.02*math.cos(2*pi*t/.1667+pi);p['body']=(.05+.12*sn(t/.3333),.1*s,.14*s);p['neck']=(.35+.12*sn(t/.3333+.3),-.2*s,0);p['head']=(-.35,-.15*s,-.2*s);p['eye']=1.28;p['beak']=.55+.35*sn(t/.3333);p['legL']=.55+.55*sn(t/.3333);p['legR']=.55-.55*sn(t/.3333);p['footL']=p['footR']=.5;p['tail']=(-.15+.1*s,.15*s,0);return p
def landing(t):
    p=base();wingf(p,t,.2,.5);e=K(t,(.15,1),(.35,.35));p['flap']=.5*e+p['flap']*e*.6;p['tip']*=e;p['fold']=K(t,(.28,0),(.5,1.06),(.65,1));p['tilt']*=1-p['fold']
    q=K(t,(0,0),(.12,1),(.27,-.35),(.42,.4),(.55,0));p['by']=-.055*q;p['body']=(K(t,(0,-.35),(.14,.25),(.35,-.08),(.55,0)),0,0);p['neck']=(K(t,(0,0),(.14,.35),(.4,0)),0,0);p['head']=(0,K(t,(.42,0),(.48,.45),(.56,-.45),(.66,0)),0);p['eye']=min(K(t,(0,1.25),(.5,1)),K(t,(.5,1),(.57,.08),(.65,1)));p['beak']=.5*K(t,(0,1),(.3,0));p['legL']=p['legR']=K(t,(0,-.4),(.1,0));return p
Q=lambda e:Euler(e,'ZYX').to_quaternion()   # three.js order XYZ == Rx*Ry*Rz
AX=lambda a,x:Quaternion(a,x)
def pose(p):
    B=ar.pose.bones;L={}
    L['Body']=(Q(p['body']),(0,p['by']*S/.57,p['bz']),1);L['Neck']=(Q(p['neck']),0,1);L['Head']=(Q(p['head']),0,1);L['Beak']=(Q((.6*(max(.25,p['beak'])-.42),0,0)),0,1)     # Cheerful Hen's beak is open to start with;L['Tail']=(Q(p['tail']),0,1)
    for s in 'LR': L['Eye'+s]=(Q((0,0,0)),0,(max(1,p['eye']*.96),p['eye'],1))
    for s,g in (('L',1),('R',-1)):
        k=p['fold'];z=AX((0,0,1),g*(p['flap']*(1-k)-.22*k));y=AX((0,1,0),g*1.60*k);x=AX((1,0,0),p['tilt']*(1-k))
        lean=AX((0,0,1),g*.20*k)
        L['Wing'+s]=(lean@y@AX((0,0,1),g*.06*k)@AX((0,0,1),g*p['flap']*(1-k))@x,(g*.085*k*S,-.015*k*S,.02*k*S),1-.14*k)
        L['Fold'+s]=(AX((0,0,1),g*.7*(1-k)),0,1)
        L['WingTip'+s]=(AX((0,0,1),g*p['tip']*(1-k))@AX((0,1,0),g*.42*k),0,1)
        L['Leg'+s]=(Q((p['leg'+s],0,0)),(0,max(0,0),0),1);L['Foot'+s]=(Q((p['foot'+s],0,0)),0,1)
    for n,(q,l,s) in L.items():
        b=B[n];b.rotation_mode='QUATERNION';b.rotation_quaternion=q;b.location=l if l else (0,0,0);b.scale=s if isinstance(s,tuple) else (s,)*3
for b in ar.pose.bones: b.rotation_mode='QUATERNION'
CL={'Idle':(idle,3),'Peck':(peck,1.6),'Walk':(walk,.6),'Alert':(alert,.4),'Panic':(panic,.4),'Takeoff':(takeoff,.4),'Flight':(flight,2/3),'Landing':(landing,.7)}
ar.animation_data_create()
for n,(fn,d) in CL.items():
    act=bpy.data.actions.new(n);ar.animation_data.action=act;fr=round(d*30)
    for i in range(fr+1):
        pose(fn(i/30))
        for b in ar.pose.bones:
            if b.name in('Root','Comb','Wattles'):continue
            b.keyframe_insert('rotation_quaternion',frame=i)
            if b.name=='Body': b.keyframe_insert('location',frame=i)
            if b.name[:3]=='Eye' or b.name in('WingL','WingR'): b.keyframe_insert('scale',frame=i)
    tr=ar.animation_data.nla_tracks.new();tr.name=n;st=tr.strips.new(n,0,act);tr.mute=True;ar.animation_data.action=None
for b in ar.pose.bones:b.matrix_basis=Matrix()
def slim(path):      # drops every track that only holds a bone where it already is: most of the file, and of the work each frame
    raw=open(path,'rb').read();n=struct.unpack('<I',raw[12:16])[0];g=json.loads(raw[20:20+n]);body=raw[28+n:]
    def values(i):
        a=g['accessors'][i];v=g['bufferViews'][a['bufferView']];w={'SCALAR':1,'VEC3':3,'VEC4':4}[a['type']]
        return np.frombuffer(body,'<f4',a['count']*w,v.get('byteOffset',0)+a.get('byteOffset',0)).reshape(-1,w)
    rest={'translation':(0,0,0),'rotation':(0,0,0,1),'scale':(1,1,1)};kept=all_=0
    for a in g['animations']:
        keep=[]
        for c in a['channels']:
            path_=c['target']['path'];at=np.array(g['nodes'][c['target']['node']].get(path_,rest[path_]));all_+=1
            if abs(values(a['samplers'][c['sampler']]['output'])-at).max()>1e-4: keep.append(c)
        kept+=len(keep);old=[a['samplers'][c['sampler']] for c in keep];a['samplers']=old
        for i,c in enumerate(keep): c['sampler']=i
        a['channels']=keep
    # In the sun full white glows and the feather lines drown in it.
    for m in g['materials']: m['pbrMetallicRoughness']['baseColorFactor']=[.82,.82,.82,1]
    used=sorted({i for a in g['animations'] for s in a['samplers'] for i in (s['input'],s['output'])}|{i for m in g['meshes'] for p in m['primitives'] for i in (*p['attributes'].values(),p['indices'])}|{s['inverseBindMatrices'] for s in g['skins']})
    to={i:k for k,i in enumerate(used)};g['accessors']=[g['accessors'][i] for i in used]
    for a in g['animations']:
        for s in a['samplers']: s['input']=to[s['input']];s['output']=to[s['output']]
    for m in g['meshes']:
        for p in m['primitives']: p['attributes']={k:to[i] for k,i in p['attributes'].items()};p['indices']=to[p['indices']]
    for s in g['skins']: s['inverseBindMatrices']=to[s['inverseBindMatrices']]
    views=sorted({a['bufferView'] for a in g['accessors']}|{i['bufferView'] for i in g['images']});out=bytearray();new=[]
    for i in views:
        v=dict(g['bufferViews'][i]);b=body[v.get('byteOffset',0):][:v['byteLength']];out+=b'\0'*(-len(out)%4);v['byteOffset']=len(out);out+=b;new.append(v)
    at={i:k for k,i in enumerate(views)}
    for a in (*g['accessors'],*g['images']): a['bufferView']=at[a['bufferView']]
    out+=b'\0'*(-len(out)%4);g['bufferViews']=new;g['buffers']=[{'byteLength':len(out)}];h=json.dumps(g,separators=(',',':')).encode();h+=b' '*(-len(h)%4)
    open(path,'wb').write(struct.pack('<4sII',b'glTF',2,28+len(h)+len(out))+struct.pack('<I4s',len(h),b'JSON')+h+struct.pack('<I4s',len(out),b'BIN\0')+out)
    print('TRACKS',all_,'->',kept,'KB',len(raw)//1000,'->',(28+len(h)+len(out))//1000)
for o in (ar,*hens.values()): o.select_set(True)
bpy.context.view_layer.objects.active=ar
bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT,'public','models','hen.glb'),use_selection=True,export_animation_mode='NLA_TRACKS',export_force_sampling=True,export_optimize_animation_size=True,export_skins=True,export_image_format='JPEG',export_image_quality=92)
slim(os.path.join(ROOT,'public','models','hen.glb'))
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT,'hen.blend'))
if not VIEWS: sys.exit()
# ---- renders
w=bpy.data.worlds.new('w');sc.world=w;w.use_nodes=True;bg=next(n for n in w.node_tree.nodes if n.type=='BACKGROUND');bg.inputs[0].default_value=(1,.9,.84,1);bg.inputs[1].default_value=.7
for loc,e,sz in (((-1.5,-2,2.2),32,1.2),((2,1,1.5),18,1)):
    l=bpy.data.lights.new('l','AREA');l.energy=e;l.size=sz;o2=bpy.data.objects.new('l',l);o2.location=loc;o2.rotation_euler=(Vector((0,0,.3))-Vector(loc)).to_track_quat('-Z','Y').to_euler();sc.collection.objects.link(o2)
bpy.ops.mesh.primitive_plane_add(size=20);fl=bpy.context.object;fm=bpy.data.materials.new('fl');fm.use_nodes=True;next(n for n in fm.node_tree.nodes if n.type=='BSDF_PRINCIPLED').inputs['Base Color'].default_value=(.95,.8,.7,1);fl.data.materials.append(fm)
cam=bpy.data.objects.new('c',bpy.data.cameras.new('c'));sc.collection.objects.link(cam);sc.camera=cam;cam.data.lens=60
sc.render.engine='CYCLES';sc.cycles.samples=20;sc.cycles.use_denoising=False;sc.render.resolution_x=sc.render.resolution_y=420;sc.view_settings.view_transform='Standard'
def shot(name,p,az,fly=False,dist=1.75,tz=.29,el=.12):
    pose(p);hens['HenStand'].hide_render=fly;hens['HenFly'].hide_render=not fly;a=math.radians(az);loc=Vector((math.sin(a)*dist,-math.cos(a)*dist,tz+dist*el));cam.location=loc;cam.rotation_euler=(Vector((0,0,tz))-loc).to_track_quat('-Z','Y').to_euler();sc.render.filepath=os.path.join(OUT,name+'.png');bpy.ops.render.render(write_still=True)
sh=[('a_idle',idle(0),42),('b_side',idle(0),90),('c_front',idle(0),0),('d_back',idle(0),150),('e_peck',peck(.4),75),('f_walk',walk(.15),60),('g_alert',alert(.1),35),('h_blink',dict(base(),eye=.08),25),
('i_panic',panic(.05),40,1),('j_takeoff',takeoff(.2),60,1),('k_up',flight(0),50,1),('l_down',flight(.0833),50,1),('m_front',flight(.04),0,1),('n_back',flight(.04),150,1),('o_land',landing(.2),50,1),('p_fold',landing(.46),50,1)]
for s in sh: shot(*s)
