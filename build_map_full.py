# Full map: Cambridge GIS inside Cambridge + Overture Maps (OSM-derived) for Boston, Allston, Brighton, Somerville.
# Same projection as build_map.py so pins/labels keep their positions.
import json, math, sys
import pyarrow.parquet as pq, shapely.wkb as wkb
from shapely.geometry import shape, box, LineString, MultiLineString, Polygon
from shapely.ops import linemerge, unary_union, transform
sys.path.insert(0,'/home/user/dating')
OV='/tmp/ov/'
D='/home/user/cambridgegis/cambridgegis_data/'
W_,E_,S_,N_=-71.1340,-71.0720,42.3505,42.3800          # projection (unchanged)
FW,FE,FS,FN=-71.150,-71.048,42.336,42.404               # data coverage
KX=math.cos(math.radians((S_+N_)/2));SC=1000/((E_-W_)*KX);H=round((N_-S_)*SC,1)
BB=box(FW,FS,FE,FN)
P=lambda lon,lat:((lon-W_)*KX*SC,(N_-lat)*SC)
proj=lambda g:transform(lambda x,y,z=None:P(x,y),g)
DEC=[1]
def fmt(v):
    if DEC[0]==0:return str(round(v))
    s=f'{v:.1f}';return s[:-2] if s.endswith('.0') else s
def poly_d(g,tol):
    g=g.simplify(tol,preserve_topology=True);out=[]
    for p in ([g] if isinstance(g,Polygon) else list(getattr(g,'geoms',[]))):
        if not isinstance(p,Polygon) or p.is_empty:continue
        for ring in [p.exterior,*p.interiors]:
            c=list(ring.coords)
            if len(c)<4:continue
            out.append('M'+' '.join(fmt(x)+' '+fmt(y) for x,y in c[:-1])+'Z')
    return ''.join(out)
def line_d(g,tol):
    g=g.simplify(tol);out=[]
    for l in ([g] if isinstance(g,LineString) else list(getattr(g,'geoms',[]))):
        if not isinstance(l,LineString) or l.is_empty:continue
        out.append('M'+' '.join(fmt(x)+' '+fmt(y) for x,y in l.coords))
    return ''.join(out)
load=lambda f:json.load(open(D+f))['features']
def cg(f):
    try:g=shape(f['geometry']).buffer(0)
    except Exception:return None
    g=g.intersection(BB);return None if g.is_empty else g
CAM=unary_union([shape(f['geometry']).buffer(0) for f in load('Boundary/City_Boundary/BOUNDARY_CityBoundary.geojson')])
CAMB=CAM.buffer(0.00005)
def ov(name,cols=None):
    for r in pq.read_table(OV+name,columns=cols).to_pylist():
        try:g=wkb.loads(r['geometry'])
        except Exception:continue
        yield r,g
out={'W':W_,'E':E_,'S':S_,'N':N_,'KX':KX,'SC':SC,'H':H}
ext=[*P(FW,FN),*P(FE,FS)];out['ext']=[round(v,1) for v in ext]
out['city']=poly_d(proj(CAM.intersection(BB)),.6)
# water: Cambridge GIS + Overture everywhere (same fill, overlaps harmless)
wat=[cg(f) for f in load('Hydro/Water_Bodies/HYDRO_WaterBodies.geojson')]
for r,g in ov('water.parquet'):
    if g.geom_type in('Polygon','MultiPolygon') and r['subtype'] not in('human_made',) and r['class']!='bay':
        g=g.buffer(0).intersection(BB)
        if not g.is_empty:wat.append(g)
wat=[proj(g) for g in wat if g]
out['water']=''.join(poly_d(g,.5) for g in wat if g.area>4)
# parks
pk=[cg(f) for f in load('Recreation/Open_Space/RECREATION_OpenSpace.geojson')]
for r,g in ov('lu.parquet'):
    if g.geom_type in('Polygon','MultiPolygon') and (r['subtype'] in('park',) or r['class'] in('recreation_ground','golf_course','cemetery','grave_yard','nature_reserve','village_green','pitch')):
        g=g.buffer(0).difference(CAM).intersection(BB)
        if not g.is_empty:pk.append(g)
pk=[proj(g) for g in pk if g]
out['parks']=''.join(poly_d(g,.6) for g in pk if g.area>6)
# buildings
bl=[cg(f) for f in load('Basemap/Buildings/BASEMAP_Buildings.geojson')]
bl=[proj(g) for g in bl if g];bl=[g for g in bl if g.area>3]
nb=0
for r,g in ov('bld.parquet',['geometry']):
    c=g.centroid
    if CAMB.contains(c) or not BB.contains(c):continue
    g=proj(g)
    if g.area>5:bl.append(g);nb+=1
DEC[0]=0;out['bldg']=''.join(poly_d(g,.7) for g in bl);DEC[0]=1
# streets
minor,major,names=[],[],{}
for f in load('Trans/Street_Centerlines/TRANS_Centerlines.geojson'):
    g=shape(f['geometry']).intersection(BB)
    if g.is_empty:continue
    g=proj(g);(major if f['properties'].get('MajorRoad') else minor).append(g)
    n=f['properties'].get('Label') or ''
    if n:names.setdefault(n,[]).append(g)
MAJ={'motorway','trunk','primary','secondary'};MIN={'tertiary','residential','unclassified','living_street'}
AB=[(' Street',' St'),(' Avenue',' Ave'),(' Drive',' Dr'),(' Boulevard',' Blvd'),(' Road',' Rd'),(' Square',' Sq')]
for r,g in ov('seg.parquet',['geometry','class','subtype','names']):
    if r['subtype']!='road' or r['class'] not in MAJ|MIN:continue
    g=g.difference(CAMB).intersection(BB)
    if g.is_empty:continue
    g=proj(g);(major if r['class'] in MAJ else minor).append(g)
    n=(r['names'] or {}).get('primary') or ''
    for a,b in AB:n=n.replace(a,b)
    if n:names.setdefault('B:'+n,[]).append(g)
out['minor']=''.join(line_d(g,.4) for g in minor)
out['major']=''.join(line_d(g,.4) for g in major)
WANT=['Massachusetts Ave','Main St','Broadway','Cambridge St','Memorial Dr','Vassar St','Hampshire St','River St','Western Ave','Prospect St','Kirkland St','Binney St','Mount Auburn St','Albany St','Putnam Ave','Brattle St',
 'B:Commonwealth Ave','B:Beacon St','B:Boylston St','B:Storrow Dr','B:Huntington Ave','B:Brighton Ave','B:Harvard Ave','B:Somerville Ave','B:Highland Ave','B:Newbury St','B:Tremont St','B:Cambridge St','B:North Harvard St','B:Western Ave','B:Soldiers Field Rd','B:Elm St','B:Washington St','B:Broadway']
labels=[]
for n in WANT:
    if n not in names:print('no label',n);continue
    parts=[]
    for g in names[n]:parts+=[g] if isinstance(g,LineString) else list(getattr(g,'geoms',[]))
    m=linemerge(MultiLineString(parts));runs=[m] if isinstance(m,LineString) else list(m.geoms)
    runs.sort(key=lambda r:-r.length)
    for r in runs[:2 if n in('Massachusetts Ave','Memorial Dr','B:Commonwealth Ave','B:Beacon St') else 1]:
        if r.length<60:continue
        p=r.interpolate(.5,normalized=True)
        a=r.interpolate(max(0,r.project(p)-12));b=r.interpolate(min(r.length,r.project(p)+12))
        ang=math.degrees(math.atan2(b.y-a.y,b.x-a.x))
        if ang>90:ang-=180
        if ang<-90:ang+=180
        labels.append([n[2:] if n.startswith('B:') else n.replace('Massachusetts Ave','Mass Ave'),round(p.x,1),round(p.y,1),round(ang)])
out['labels']=labels
T=[[f['properties']['STATION'].title(),*[round(v,1) for v in P(*f['geometry']['coordinates'][:2])]] for f in load('Trans/Subway_Stations/TRANS_SubwayStations.geojson') if BB.contains(shape(f['geometry']))]
BOS=[('Charles/MGH',42.3611,-71.0709),('Park St',42.3564,-71.0625),('Downtown Crossing',42.3554,-71.0604),('Government Center',42.3596,-71.0594),('North Station',42.3654,-71.0603),('Science Park',42.3667,-71.0676),('Boylston',42.3532,-71.0644),('Arlington',42.3519,-71.0706),('Copley',42.3500,-71.0774),('Hynes',42.3479,-71.0877),('Kenmore',42.3489,-71.0953),('Back Bay',42.3474,-71.0754),('Prudential',42.3455,-71.0817),('Symphony',42.3426,-71.0850),('Fenway',42.3453,-71.1042),('Harvard Ave',42.3501,-71.1307),('Boston Landing',42.3569,-71.1396),('Union Sq',42.3775,-71.0947),('Gilman Sq',42.3878,-71.0965),('Ball Sq',42.4001,-71.1112),('Davis',42.3967,-71.1218),('Sullivan Sq',42.3840,-71.0770),('Community College',42.3737,-71.0695),('Haymarket',42.3630,-71.0583),('Bowdoin',42.3614,-71.0620)]
have={t[0].lower() for t in T}
T+=[[n,*[round(v,1) for v in P(lo,la)]] for n,la,lo in BOS if n.lower() not in have]
out['T']=T
json.dump(out,open('/home/user/dating/basemap.json','w'),separators=(',',':'))
print('overture bldgs',nb)
for k,v in out.items():print(k,len(json.dumps(v)) if isinstance(v,(str,list)) else v)
