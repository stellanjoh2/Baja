# Builds public/models/hen.glb from scratch: mesh, painted texture, rig and 8 clips.
# python3 scripts/hen_blender.py   (needs bpy, numpy and pillow)
# Also writes hen.blend, the texture and test renders to originals/hen/, which is not in git.
import bpy, math, numpy as np, os
from mathutils import Vector, Quaternion, Euler, Matrix
from PIL import Image
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT=os.path.join(ROOT,'originals','hen');os.makedirs(OUT,exist_ok=True)
S=0.57; N=1024
bpy.ops.wm.read_factory_settings(use_empty=True)
V=[];W=[];F=[];FU=[];FP=[]     # verts, weights, faces, uvs, paint part
def v(p,w): V.append(tuple(p)); W.append(w if isinstance(w,dict) else {w:1}); return len(V)-1
def f(idx,uv,part): F.append(idx);FU.append(uv);FP.append(part)
R=dict(head=(4,548,1020,1020),body=(4,72,508,540),wing=(532,268,1020,532),tail=(532,8,764,260),eye=(780,8,1020,248))
def ruv(r,a,b): x0,y0,x1,y1=R[r]; return ((x0+(x1-x0)*a)/N,(y0+(y1-y0)*b)/N)
SW=['red','orange','claw','mouth']
def sw(n,g): i=SW.index(n); return ((i*64+32)/N,(8+48*min(1,max(0,g)))/N)
def outward(tri,c):
    a,b,d=[Vector(V[i]) for i in tri]; n=(b-a).cross(d-a); return n.dot((a+b+d)/3-Vector(c))>=0
def tri(idx,uvs,part,c):
    if not outward(idx,c): idx=[idx[0],idx[2],idx[1]];uvs=[uvs[0],uvs[2],uvs[1]]
    f(idx,uvs,part)
# ---- lofts
def loft(rings,poles,part,weights,seg=10):
    rows=[]
    n=len(rings); lo=min([r[0] for r in rings]+[p[0] for p in poles if p]); hi=max([r[0]+r[4] for r in rings]+[p[0] for p in poles if p])
    tv=lambda k: k/(n+1)
    for i,(z,cy,rx,ry,tilt) in enumerate(rings):
        row=[]
        for k in range(seg):
            p=k*2*math.pi/seg; row.append(v((rx*math.sin(p),cy-ry*math.cos(p),z+tilt*(1-math.cos(p))/2),weights[i]))
        rows.append(row)
    u=lambda k:(k if k<=seg/2 else seg-k)/(seg/2)
    cen=lambda i:(0,rings[i][1],rings[i][0]+rings[i][4]/2)
    for i in range(n-1):
        c=((np.array(cen(i))+np.array(cen(i+1)))/2)
        for k in range(seg):
            q=(k+1)%seg; a,b,d,e=rows[i][k],rows[i][q],rows[i+1][q],rows[i+1][k]
            ua,ub=(ruv(part,u(k),tv(i+1)),ruv(part,u(q),tv(i+1))); ud,ue=(ruv(part,u(q),tv(i+2)),ruv(part,u(k),tv(i+2)))
            if k<seg/2: tri([a,b,d],[ua,ub,ud],part,c);tri([a,d,e],[ua,ud,ue],part,c)
            else: tri([a,b,e],[ua,ub,ue],part,c);tri([b,d,e],[ub,ud,ue],part,c)
    for end,p in ((0,poles[0]),(n-1,poles[1])):
        if not p: continue
        pi=v((0,p[1],p[0]),weights[end])
        for k in range(seg):
            q=(k+1)%seg
            tri([rows[end][k],rows[end][q],pi],[ruv(part,u(k),tv(end+1)),ruv(part,u(q),tv(end+1)),ruv(part,(u(k)+u(q))/2,0 if end==0 else 1)],part,(0,rings[end][1],.45 if part=='body' else .85))
loft([(.25,.0,.165,.185,0),(.335,-.01,.262,.295,0),(.455,0,.298,.342,0),(.57,.005,.268,.32,0),(.65,-.01,.175,.235,.012)],[(.215,.01),(.69,-.03)],'body',['Body']*5)
loft([(.585,-.125,.218,.218,.10),(.685,-.13,.176,.176,.05),(.79,-.135,.148,.148,.01),(.895,-.138,.141,.141,0),(.968,-.135,.108,.11,0)],[None,(1.003,-.13)],'head',
     [{'Body':.6,'Neck':.4},{'Body':.1,'Neck':.9},{'Neck':.4,'Head':.6},'Head','Head'])
# ---- eyes
for s in (1,-1):
    a=math.radians(43); n=Vector((s*math.sin(a),-math.cos(a),.06)).normalized(); t=Vector((s*math.cos(a),math.sin(a),0)); up=Vector((0,0,1))
    c=Vector((0,-.138,.876))+n*.139; r=.055
    w={'EyeL' if s>0 else 'EyeR':1}
    hub=v(c+n*.026,w); ring=[]
    for k in range(8):
        q=(k+.5)*math.pi/4; x,y=math.cos(q)*r,math.sin(q)*r*1.05
        ring.append((v(c+t*x+up*y-n*(x*x/(2*.139)+.004+max(0,y)*.12),w),(.5+.5*math.cos(q)*.96,.5+.5*math.sin(q)*.96)))
    for k in range(8):
        i,ui=ring[k]; j,uj=ring[(k+1)%8]
        tri([hub,i,j],[ruv('eye',.5,.5),ruv('eye',*ui),ruv('eye',*uj)],'eye',(0,-.138,.876))
# ---- beak
def poly(vs,faces,c,bone):
    ids=[v(p[:3],bone) for p in vs]
    for t in faces: tri([ids[i] for i in t],[sw(vs[i][3],vs[i][4]) for i in t],'flat',c)
o='orange'
poly([(0,-.265,.893,o,.9),(.05,-.245,.845,o,.5),(-.05,-.245,.845,o,.5),(0,-.338,.875,o,1),(0,-.392,.828,o,.7)],[(0,1,3),(0,3,2),(1,4,3),(2,3,4)],(0,-.27,.845),'Head')
poly([(.05,-.245,.845,'mouth',.6),(-.05,-.245,.845,'mouth',.6),(0,-.392,.828,'mouth',.6)],[(0,1,2)],(0,-.3,.9),'Head')
poly([(.043,-.245,.842,o,.3),(-.043,-.245,.842,o,.3),(0,-.36,.822,o,.4),(0,-.268,.79,o,0)],[(0,3,2),(1,3,2)],(0,-.28,.86),'Beak')
poly([(.043,-.245,.842,'mouth',.9),(-.043,-.245,.842,'mouth',.9),(0,-.36,.822,'mouth',.9)],[(0,1,2)],(0,-.3,.7),'Beak')
# ---- comb
out=[(-.2,.955),(-.232,1.005),(-.215,1.06),(-.168,1.075),(-.13,1.03),(-.108,1.052),(-.068,1.043),(-.052,1.01),(-.022,1.012),(-.004,.978),(-.04,.94)]
ids=[v((0,y,z),'Comb') for y,z in out]
for s in (1,-1):
    h=v((s*.032,-.135,1.0),'Comb')
    for k in range(len(out)):
        q=(k+1)%len(out); g=lambda i:.2+.8*(out[i][1]-.94)/.13
        tri([ids[k],ids[q],h],[sw('red',g(k)),sw('red',g(q)),sw('red',.6)],'flat',(0,-.125,.985))
# ---- wattles
for s in (1,-1):
    c=Vector((s*.027,-.288,.77)); r='red'
    vs=[(c.x,c.y+.012,.825,r,.9),(c.x,c.y,.725,r,.0)]+[(c.x+math.sin(q)*.029,c.y-math.cos(q)*.026,.758,r,.45) for q in (0,math.pi/2,math.pi,3*math.pi/2)]
    poly(vs,[(e,2+k,2+(k+1)%4) for e in (0,1) for k in range(4)],c,'Wattles')
# ---- tail lobes
def lobe(base,d,L,w,th):
    d=Vector(d).normalized(); x=Vector((1,0,0)); x=(x-d*x.dot(d)).normalized(); b=d.cross(x); base=Vector(base)
    a=v(base,'Tail');e=v(base+d*L,'Tail'); rs=[]
    for g,k in ((.45,.8),(.82,.86)):
        rs.append([(v(base+d*L*g+o2,'Tail'),uu,g) for o2,uu in ((b*w*k,0),(x*th*k,.5),(-b*w*k,1),(-x*th*k,.5))])
    c=base+d*L*.6; U=lambda t:ruv('tail',t[1],t[2])
    for k in range(4):
        q=(k+1)%4; A,B,C,D=rs[0][k],rs[0][q],rs[1][q],rs[1][k]
        tri([a,A[0],B[0]],[ruv('tail',.5,0),U(A),U(B)],'tail',c)
        tri([A[0],B[0],C[0]],[U(A),U(B),U(C)],'tail',c);tri([A[0],C[0],D[0]],[U(A),U(C),U(D)],'tail',c)
        tri([e,D[0],C[0]],[ruv('tail',.5,1),U(D),U(C)],'tail',c)
lobe((0,.17,.54),(0,.58,.80),.42,.115,.055)
for s in (1,-1): lobe((s*.02,.19,.52),(s*.22,.85,.52),.36,.105,.05)
lobe((0,.2,.47),(0,1,.10),.27,.095,.055)
# ---- wings, rest pose = open, span along +-X, feathers hang down
def wing(s):
    b='WingL' if s>0 else 'WingR'; t='WingTipL' if s>0 else 'WingTipR'
    O=Vector((s*.225,-.07,.6)); angs=[14,-12,-36,-60,-84]; Ls=[.47,.46,.40,.32,.24]
    P=lambda a,l:(l*math.cos(math.radians(a)),l*math.sin(math.radians(a)))
    def vv(p,y=0):
        k=min(1,max(0,(p[0]-.14)/.16)); w={b:1-k,t:k}; w={n:x for n,x in w.items() if x>0}
        return (v(O+Vector((s*p[0],y+max(0,-p[1])*.12,p[1])),w),p)
    U=lambda q:ruv('wing',(q[1][0]+.03)/.52,(q[1][1]+.26)/.40)
    notch=[vv((-.01,.06))]+[vv(P((angs[i]+angs[i+1])/2,(Ls[i]+Ls[i+1])/2*.80)) for i in range(4)]+[vv((-.01,-.10))]
    tips=[(vv(P(a+7.5,l*.97)),vv(P(a-7.5,l*.97))) for a,l in zip(angs,Ls)]
    HH=[]
    for side in (1,-1):
        H=vv((.02,0),side*.045);HH.append(H)
        for i in range(5):
            C=vv(P(angs[i],Ls[i]*.66),side*.034); a,e=tips[i]; n0,n1=notch[i],notch[i+1]
            for T in ((C,a,e),(C,n0,a),(C,e,n1),(H,n0,C),(H,C,n1)):
                c=O+Vector((s*.15,-side*.6,-.05)); tri([q[0] for q in T],[U(q) for q in T],'wing',c)
    for n0 in (notch[0],notch[-1]): tri([HH[0][0],HH[1][0],n0[0]],[U(HH[0]),U(HH[1]),U(n0)],'wing',O+Vector((s*.15,0,-.02)))
wing(1);wing(-1)
# ---- legs
for s in (1,-1):
    X=s*.115;L='LegL' if s>0 else 'LegR';FT='FootL' if s>0 else 'FootR'
    up=[(v((X+.095*math.sin(q),.02-.11*math.cos(q),.335),{'Body':.5,L:.5}),q) for q in [k*2*math.pi/5 for k in range(5)]]
    lo=[(v((X+.075*math.sin(q),.02-.08*math.cos(q),.235),L),q) for _,q in up]; pb=v((X,.02,.175),L)
    uv=lambda q,h:ruv('body',.35+.15*math.sin(q),h)
    for k in range(5):
        q=(k+1)%5;c=(X,.02,.27)
        tri([up[k][0],up[q][0],lo[q][0]],[uv(up[k][1],.3),uv(up[q][1],.3),uv(lo[q][1],.17)],'body2',c)
        tri([up[k][0],lo[q][0],lo[k][0]],[uv(up[k][1],.3),uv(lo[q][1],.17),uv(lo[k][1],.17)],'body2',c)
        tri([lo[k][0],lo[q][0],pb],[uv(lo[k][1],.17),uv(lo[q][1],.17),uv(0,.08)],'body2',c)
    A=[v((X+.027*math.sin(q),.02-.027*math.cos(q),.21),L) for q in [k*math.pi/2+math.pi/4 for k in range(4)]]
    B=[v((X+.031*math.sin(q),.02-.031*math.cos(q),.035),FT) for q in [k*math.pi/2+math.pi/4 for k in range(4)]]
    for k in range(4):
        q=(k+1)%4;c=(X,.02,.12);tri([A[k],A[q],B[q]],[sw(o,.55),sw(o,.55),sw(o,.8)],'flat',c);tri([A[k],B[q],B[k]],[sw(o,.55),sw(o,.8),sw(o,.8)],'flat',c)
    def toe(ang,ln,full):
        d=Vector((s*math.sin(ang),-math.cos(ang),0));p=Vector((d.y,-d.x,0));b=Vector((X,.02,0))
        r=lambda l,w,h:[v(b+d*l+p*w,FT),v(b+d*l-p*w,FT),v(b+d*l+Vector((0,0,h)),FT)]
        r0=r(-.005,.034,.072); c=b+d*ln*.5+Vector((0,0,.015)); gs=[.35,.35,1]
        if full:
            r1=r(ln*.74,.027,.048)
            for k in range(3):
                q=(k+1)%3
                if k==0: pass
                tri([r0[k],r0[q],r1[q]],[sw(o,gs[k]),sw(o,gs[q]),sw(o,gs[q])],'flat',c);tri([r0[k],r1[q],r1[k]],[sw(o,gs[k]),sw(o,gs[q]),sw(o,gs[k])],'flat',c)
            r1b=r(ln*.74,.027,.048);tp=v(b+d*ln+Vector((0,0,.006)),FT)
            for k in range(3): q=(k+1)%3;tri([r1b[k],r1b[q],tp],[sw('claw',gs[k]),sw('claw',gs[q]),sw('claw',.6)],'flat',c)
        else:
            tp=v(b+d*ln+Vector((0,0,.008)),FT)
            for k in range(3): q=(k+1)%3;tri([r0[k],r0[q],tp],[sw(o,gs[k]),sw(o,gs[q]),sw(o,.5)],'flat',c)
    toe(math.radians(4),.165,1);toe(math.radians(48),.145,1);toe(math.radians(-42),.145,1);toe(math.pi,.09,0)
# ---- texture: evaluate a paint function at the 3D position under each texel
CREAM=np.array([250,226,200.]);LIGHT=np.array([255,240,220.]);SHADE=np.array([214,164,122.]);DARK=np.array([62,38,32.])
img=np.full((N,N,3),CREAM);done=np.zeros((N,N),bool)
def ss(a,b,x): t=np.clip((x-a)/(b-a),0,1);return t*t*(3-2*t)
def mix(c,d,k): return c*(1-k[...,None])+d*k[...,None]
def seg(px,py,a,b):
    a,b=np.array(a),np.array(b);d=b-a;t=np.clip(((px-a[0])*d[0]+(py-a[1])*d[1])/(d@d),0,1);return np.hypot(px-a[0]-t*d[0],py-a[1]-t*d[1]),t
def paint(part,P,uv):
    x,y,z=abs(P[...,0]),P[...,1],P[...,2]; c=np.broadcast_to(CREAM,P.shape).copy()
    if part=='body2': return mix(c,SHADE,.45*(1-ss(.17,.33,z)))
    if part=='body':
        c=mix(c,SHADE,.55*(1-ss(.2,.46,z)));c=mix(c,LIGHT,.5*ss(.5,.68,z))
        ph=np.arctan2(x,-(y+.125));r=np.hypot(x,y+.125);e=.585+.05*(1-np.cos(ph))
        return mix(c,SHADE,.55*np.exp(-(np.clip(e-z,0,1)/.035)**2)*(r<.45))
    if part=='head':
        ph=np.arctan2(x,-(y+.135))
        c=mix(c,LIGHT,.75*ss(.66,.9,z))
        zc=z-.05*(1-np.cos(ph)); k=5; fr=(ph/math.pi*k+.0)%1; edge=.585+.052*(1-np.sqrt(np.clip(1-(2*fr-1)**2*.98,0,1)))
        dd=zc-edge
        c=mix(c,SHADE,.32*(1-ss(.0,.03,dd))); c=mix(c,SHADE*.93,1-ss(-.004,.002,dd)); 
        a=ph*.141; ea=math.radians(43)*.141          # arc-length coords
        t=(a-ea+.002)/.042;zb=.956-.013*t*t;hw=.0068*np.clip(1-abs(t)**3*.75,.05,1)
        c=mix(c,DARK,(1-ss(-.0015,.0015,abs(z-zb)-hw))*(1-ss(.97,1.03,abs(t))))
        for q,l in ((8,.030),(27,.032),(46,.028)):
            q=math.radians(q);p0=(ea+math.cos(q)*.050,.876+math.sin(q)*.053);p1=(p0[0]+math.cos(q)*l,p0[1]+math.sin(q)*l*.9+.006)
            d,t=seg(a,z,p0,p1);c=mix(c,DARK,1-ss(-.0015,.0015,d-(.0062-.0045*t)))
        d=np.hypot(a-ea,z-.876);c=mix(c,SHADE,.5*(1-ss(.054,.075,d))*(z<.89))
        return c
    x0,y0,x1,y1=R.get(part,(0,0,1,1)); u=(uv[...,0]*N-x0)/(x1-x0);w=(uv[...,1]*N-y0)/(y1-y0)
    if part=='eye':
        X=2*u-1;Y=2*w-1;r=np.hypot(X,Y);c=np.broadcast_to(np.array([255,253,248.]),P.shape).copy()
        c=mix(c,np.array([205,190,180.]),.5*ss(.6,1,r)*(Y<.3))
        pr=np.hypot((X+.34)/.40,(Y+.05)/.50);c=mix(c,np.array([24,16,16.]),1-ss(.95,1.03,pr))
        c=mix(c,np.array([255,255,255.]),1-ss(.9,1.1,np.hypot(X+.26,Y-.16)/.12))
        return mix(c,DARK,ss(.80,.85,r+.05*Y)*ss(-.05,.25,Y+.15*X))
    if part=='tail': return mix(mix(c,LIGHT,.6*ss(.4,.95,w)),SHADE,.6*(1-ss(.15,.6,w))+.25*ss(.35,.5,abs(u-.5)))
    if part=='wing':
        px=u*.52-.03;pz=w*.40-.26;c=mix(c,LIGHT,.5*ss(.1,.4,np.hypot(px,pz)))
        an=np.degrees(np.arctan2(pz,px));rr=np.hypot(px,pz)
        for q in (1,-24,-48,-72):
            d=abs(np.radians(an-q))*rr;c=mix(c,SHADE,.75*(1-ss(.0,.011,d))*ss(.14,.27,rr/(1 if q>-40 else .72)))
        return c
    return c
for i,n in enumerate(SW):
    lo,hi={'red':((176,30,28),(232,62,50)),'orange':((222,126,16),(255,178,38)),'claw':((104,62,40),(150,96,66)),'mouth':((90,22,24),(150,44,40))}[n]
    g=np.clip((np.arange(64)-8)/48,0,1)[:,None]; img[0:64,i*64:(i+1)*64]=(np.array(lo)*(1-g)+np.array(hi)*g)[:,None,:]
done[0:64,0:256]=True
for idx,uv,part in zip(F,FU,FP):
    if part in('flat','body2'): continue
    q=np.array(uv)*N; lo=np.floor(q.min(0)).astype(int)-4;hi=np.ceil(q.max(0)).astype(int)+4;lo=np.clip(lo,0,N-1);hi=np.clip(hi,0,N)
    gx,gy=np.meshgrid(np.arange(lo[0],hi[0])+.5,np.arange(lo[1],hi[1])+.5);d=q[1]-q[0];e=q[2]-q[0];den=d[0]*e[1]-d[1]*e[0]
    if abs(den)<1e-6: continue
    b=((gx-q[0,0])*e[1]-(gy-q[0,1])*e[0])/den;g=((gy-q[0,1])*d[0]-(gx-q[0,0])*d[1])/den
    P0=[np.array(V[i]) for i in idx];P=(1-b-g)[...,None]*P0[0]+b[...,None]*P0[1]+g[...,None]*P0[2]
    col=paint(part,P,np.stack([gx/N,gy/N],-1)); ins=(b>=-1e-3)&(g>=-1e-3)&(b+g<=1.001)
    sl=(slice(lo[1],hi[1]),slice(lo[0],hi[0])); m=ins|(~done[sl]&(b>-.12)&(g>-.12)&(b+g<1.12)); img[sl]=np.where(m[...,None],col,img[sl]); done[sl]|=ins
Image.fromarray(img[::-1].clip(0,255).astype('uint8')).resize((512,512),Image.LANCZOS).save(os.path.join(OUT,'hen_texture.png'))
# ---- mesh
me=bpy.data.meshes.new('HenMesh');me.from_pydata([Vector(p)*S for p in V],[],F);ul=me.uv_layers.new(name='UVMap')
for p,uv in zip(me.polygons,FU):
    p.use_smooth=True
    for l,q in zip(p.loop_indices,uv): ul.data[l].uv=q
ob=bpy.data.objects.new('HenMesh',me);sc=bpy.context.scene;sc.collection.objects.link(ob)
mt=bpy.data.materials.new('HenMat');mt.use_nodes=True;nt=mt.node_tree;bs=next(n for n in nt.nodes if n.type=='BSDF_PRINCIPLED');tx=nt.nodes.new('ShaderNodeTexImage');tx.image=bpy.data.images.load(os.path.join(OUT,'hen_texture.png'));tx.image.pack()
nt.links.new(tx.outputs[0],bs.inputs['Base Color']);bs.inputs['Roughness'].default_value=.85;bs.inputs['Metallic'].default_value=0;me.materials.append(mt)
# ---- rig: every bone points up, so its local axes equal glTF world axes (X left, Y up, Z forward)
BN={'Root':(None,(0,0,0)),'Body':('Root',(0,.0,.42)),'Neck':('Body',(0,-.10,.62)),'Head':('Neck',(0,-.13,.79)),'Beak':('Head',(0,-.25,.84)),'Comb':('Head',(0,-.12,.97)),'Wattles':('Head',(0,-.28,.82)),
'EyeL':('Head',(.095,-.24,.876)),'EyeR':('Head',(-.095,-.24,.876)),'Tail':('Body',(0,.2,.5)),'WingL':('Body',(.225,-.07,.6)),'WingTipL':('WingL',(.425,-.07,.6)),'WingR':('Body',(-.225,-.07,.6)),'WingTipR':('WingR',(-.425,-.07,.6)),
'LegL':('Root',(.115,.02,.28)),'FootL':('LegL',(.115,.02,.05)),'LegR':('Root',(-.115,.02,.28)),'FootR':('LegR',(-.115,.02,.05))}
ar=bpy.data.objects.new('Hen',bpy.data.armatures.new('HenRig'));sc.collection.objects.link(ar);bpy.context.view_layer.objects.active=ar;bpy.ops.object.mode_set(mode='EDIT')
for n,(pa,p) in BN.items():
    b=ar.data.edit_bones.new(n);b.head=Vector(p)*S;b.tail=b.head+Vector((0,0,.05));b.roll=0
    if pa:b.parent=ar.data.edit_bones[pa]
bpy.ops.object.mode_set(mode='OBJECT')
for n in BN: ob.vertex_groups.new(name=n)
for i,w in enumerate(W):
    for n,x in w.items(): ob.vertex_groups[n].add([i],x,'REPLACE')
ob.parent=ar;md=ob.modifiers.new('Rig','ARMATURE');md.object=ar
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
def wingf(p,t,per,tilt): a=2*pi*t/per;p['fold']=0;p['tilt']=tilt;p['flap']=.12+.85*math.cos(a);p['tip']=.55*math.sin(a)
def panic(t):
    p=base();s=sn(t/.4);wingf(p,t,.2,.35);p['by']=.035*abs(s);p['body']=(-.18,.22*s,.16*s);p['neck']=(.1*sn(t/.2),-.3*s,0);p['head']=(.1,-.3*s,.2*s);p['eye']=1.3;p['beak']=.55+.3*sn(t/.2);p['legL']=.95*sn(t/.4+.25);p['legR']=-p['legL'];p['tail']=(.35,.2*s,0);return p
def takeoff(t):
    p=base();c=K(t,(0,0),(.09,1),(.18,0));u=K(t,(.09,0),(.24,1));wingf(p,t,.1333,.35+.55*u);p['fold']=K(t,(0,.8),(.08,0));p['by']=-.06*c+.03*u;p['body']=(.2*c-.42*u,0,0);p['neck']=(.25*u,0,0);p['head']=(.1*u,0,0);p['eye']=1.3;p['beak']=.7;p['legL']=.7*u;p['legR']=.5*u;p['tail']=(.3,0,0);return p
def flight(t):
    p=base();s=sn(t/.6667);wingf(p,t,.1667,.9);p['by']=.02*math.cos(2*pi*t/.1667+pi);p['body']=(.05+.12*sn(t/.3333),.1*s,.14*s);p['neck']=(.35+.12*sn(t/.3333+.3),-.2*s,0);p['head']=(-.35,-.15*s,-.2*s);p['eye']=1.28;p['beak']=.55+.35*sn(t/.3333);p['legL']=.55+.55*sn(t/.3333);p['legR']=.55-.55*sn(t/.3333);p['footL']=p['footR']=.5;p['tail']=(-.15+.1*s,.15*s,0);return p
def landing(t):
    p=base();wingf(p,t,.2,.5);e=K(t,(.15,1),(.35,.35));p['flap']=.5*e+p['flap']*e*.6;p['tip']*=e;p['fold']=K(t,(.33,0),(.55,1.06),(.7,1));p['tilt']*=1-p['fold']
    q=K(t,(0,0),(.12,1),(.27,-.35),(.42,.4),(.55,0));p['by']=-.055*q;p['body']=(K(t,(0,-.35),(.14,.25),(.35,-.08),(.55,0)),0,0);p['neck']=(K(t,(0,0),(.14,.35),(.4,0)),0,0);p['head']=(0,K(t,(.42,0),(.48,.45),(.56,-.45),(.66,0)),0);p['eye']=min(K(t,(0,1.25),(.5,1)),K(t,(.5,1),(.57,.08),(.65,1)));p['beak']=.5*K(t,(0,1),(.3,0));p['legL']=p['legR']=K(t,(0,-.4),(.1,0));return p
Q=lambda e:Euler(e,'ZYX').to_quaternion()   # three.js order XYZ == Rx*Ry*Rz
AX=lambda a,x:Quaternion(a,x)
def pose(p):
    B=ar.pose.bones;L={}
    L['Body']=(Q(p['body']),(0,p['by']*S/.57,p['bz']),1);L['Neck']=(Q(p['neck']),0,1);L['Head']=(Q(p['head']),0,1);L['Beak']=(Q((p['beak'],0,0)),0,1);L['Tail']=(Q(p['tail']),0,1)
    for s in 'LR': L['Eye'+s]=(Q((0,0,0)),0,(max(1,p['eye']*.96),p['eye'],1))
    for s,g in (('L',1),('R',-1)):
        k=p['fold'];z=AX((0,0,1),g*(p['flap']*(1-k)-.22*k));y=AX((0,1,0),g*1.60*k);x=AX((1,0,0),p['tilt']*(1-k))
        lean=AX((0,0,1),g*.20*k)
        L['Wing'+s]=(lean@y@AX((0,0,1),g*.06*k)@AX((0,0,1),g*p['flap']*(1-k))@x,(g*.085*k*S,-.015*k*S,.02*k*S),1-.14*k)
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
print('TRIS',len(F),'VERTS',len(V))
sel=lambda:[o.select_set(True) for o in (ar,ob)];sel()
bpy.ops.export_scene.gltf(filepath=os.path.join(ROOT,'public','models','hen.glb'),use_selection=True,export_animation_mode='NLA_TRACKS',export_force_sampling=True,export_optimize_animation_size=True,export_skins=True,export_image_format='AUTO')
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT,'hen.blend'))
# ---- renders
w=bpy.data.worlds.new('w');sc.world=w;w.use_nodes=True;bg=next(n for n in w.node_tree.nodes if n.type=='BACKGROUND');bg.inputs[0].default_value=(1,.9,.84,1);bg.inputs[1].default_value=.7
for loc,e,sz in (((-1.5,-2,2.2),32,1.2),((2,1,1.5),18,1)):
    l=bpy.data.lights.new('l','AREA');l.energy=e;l.size=sz;o2=bpy.data.objects.new('l',l);o2.location=loc;o2.rotation_euler=(Vector((0,0,.3))-Vector(loc)).to_track_quat('-Z','Y').to_euler();sc.collection.objects.link(o2)
bpy.ops.mesh.primitive_plane_add(size=20);fl=bpy.context.object;fm=bpy.data.materials.new('fl');fm.use_nodes=True;next(n for n in fm.node_tree.nodes if n.type=='BSDF_PRINCIPLED').inputs['Base Color'].default_value=(.95,.8,.7,1);fl.data.materials.append(fm)
cam=bpy.data.objects.new('c',bpy.data.cameras.new('c'));sc.collection.objects.link(cam);sc.camera=cam;cam.data.lens=60
sc.render.engine='CYCLES';sc.cycles.samples=20;sc.cycles.use_denoising=False;sc.render.resolution_x=sc.render.resolution_y=420;sc.view_settings.view_transform='Standard'
def shot(name,p,az,dist=1.45,tz=.29,el=.12):
    pose(p);a=math.radians(az);loc=Vector((math.sin(a)*dist,-math.cos(a)*dist,tz+dist*el));cam.location=loc;cam.rotation_euler=(Vector((0,0,tz))-loc).to_track_quat('-Z','Y').to_euler();sc.render.filepath=os.path.join(OUT,name+'.png');bpy.ops.render.render(write_still=True)
sh=[('a_idle',idle(0),42),('b_open',dict(base(),fold=0,flap=.15,beak=.6),42),('c_side',idle(0),90),('d_front',idle(0),0),('e_back',idle(0),150),('f_peck',peck(.4),75),('g_walk',walk(.15),60),('h_flight',flight(.0),50),('i_flight2',flight(.0833),50)]
for n,p,a in sh: shot(n,p,a)
