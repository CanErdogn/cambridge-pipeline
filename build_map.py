import json, math, sys
from shapely.geometry import shape, box, LineString, MultiLineString, Polygon, MultiPolygon
from shapely.ops import linemerge, unary_union

D = '/home/user/cambridgegis/cambridgegis_data/'
W_, E_, S_, N_ = -71.1340, -71.0720, 42.3505, 42.3800
KX = math.cos(math.radians((S_ + N_) / 2))
SC = 1000 / ((E_ - W_) * KX)
H = round((N_ - S_) * SC, 1)
BB = box(W_ - .002, S_ - .002, E_ + .002, N_ + .002)

def P(lon, lat):
    return ((lon - W_) * KX * SC, (N_ - lat) * SC)

def proj(g):
    from shapely.ops import transform
    return transform(lambda x, y, z=None: P(x, y), g)

def load(f):
    return json.load(open(D + f))['features']

DEC=[1]
def fmt(v):
    if DEC[0]==0: return str(round(v))
    s = f'{v:.1f}'
    return s[:-2] if s.endswith('.0') else s

def poly_d(g, tol):
    g = g.simplify(tol, preserve_topology=True)
    out = []
    polys = [g] if isinstance(g, Polygon) else list(getattr(g, 'geoms', []))
    for p in polys:
        if not isinstance(p, Polygon) or p.is_empty:
            continue
        for ring in [p.exterior, *p.interiors]:
            c = list(ring.coords)
            if len(c) < 4:
                continue
            out.append('M' + ' '.join(fmt(x) + ' ' + fmt(y) for x, y in c[:-1]) + 'Z')
    return ''.join(out)

def line_d(g, tol):
    g = g.simplify(tol)
    ls = [g] if isinstance(g, LineString) else list(getattr(g, 'geoms', []))
    out = []
    for l in ls:
        if not isinstance(l, LineString) or l.is_empty:
            continue
        c = list(l.coords)
        out.append('M' + ' '.join(fmt(x) + ' ' + fmt(y) for x, y in c))
    return ''.join(out)

def clipP(f):
    try:
        g = shape(f['geometry']).buffer(0)
    except Exception:
        return None
    g = g.intersection(BB)
    return None if g.is_empty else proj(g)

out = {'W': W_, 'E': E_, 'S': S_, 'N': N_, 'KX': KX, 'SC': SC, 'H': H}
city = [clipP(f) for f in load('Boundary/City_Boundary/BOUNDARY_CityBoundary.geojson')]
out['city'] = ''.join(poly_d(g, .6) for g in city if g)
water = [clipP(f) for f in load('Hydro/Water_Bodies/HYDRO_WaterBodies.geojson')]
out['water'] = ''.join(poly_d(g, .5) for g in water if g and g.area > 4)
parks = [clipP(f) for f in load('Recreation/Open_Space/RECREATION_OpenSpace.geojson')]
out['parks'] = ''.join(poly_d(g, .5) for g in parks if g and g.area > 6)
bl = [clipP(f) for f in load('Basemap/Buildings/BASEMAP_Buildings.geojson')]
bl = [g for g in bl if g and g.area > 3]
DEC[0]=0
out['bldg'] = ''.join(poly_d(g, .6) for g in bl)
DEC[0]=1
# streets
cl = load('Trans/Street_Centerlines/TRANS_Centerlines.geojson')
minor, major = [], []
names = {}
for f in cl:
    g = shape(f['geometry']).intersection(BB)
    if g.is_empty:
        continue
    g = proj(g)
    (major if f['properties'].get('MajorRoad') else minor).append(g)
    n = f['properties'].get('Label') or ''
    if n:
        names.setdefault(n, []).append(g)
out['minor'] = ''.join(line_d(g, .4) for g in minor)
out['major'] = ''.join(line_d(g, .4) for g in major)
# labels: longest merged run per chosen street
WANT = ['Massachusetts Ave', 'Main St', 'Broadway', 'Cambridge St', 'Memorial Dr', 'Vassar St', 'Hampshire St',
        'River St', 'Western Ave', 'Prospect St', 'Kirkland St', 'Binney St', 'Mount Auburn St', 'Albany St', 'Putnam Ave', 'Brattle St', 'Hampshire St']
labels = []
for n in WANT:
    if n not in names:
        continue
    parts = []
    for g in names[n]:
        parts += [g] if isinstance(g, LineString) else list(getattr(g, 'geoms', []))
    m = linemerge(MultiLineString(parts))
    runs = [m] if isinstance(m, LineString) else list(m.geoms)
    runs.sort(key=lambda r: -r.length)
    for r in runs[:2 if n in ('Massachusetts Ave', 'Memorial Dr') else 1]:
        if r.length < 60:
            continue
        p = r.interpolate(.5, normalized=True)
        a = r.interpolate(max(0, r.project(p) - 12)); b = r.interpolate(min(r.length, r.project(p) + 12))
        ang = math.degrees(math.atan2(b.y - a.y, b.x - a.x))
        if ang > 90: ang -= 180
        if ang < -90: ang += 180
        labels.append([n.replace('Massachusetts Ave', 'Mass Ave'), round(p.x, 1), round(p.y, 1), round(ang)])
out['labels'] = labels
st = [f for f in load('Trans/Subway_Stations/TRANS_SubwayStations.geojson')]
out['T'] = [[f['properties']['STATION'].title(), *[round(v, 1) for v in P(*f['geometry']['coordinates'][:2])]] for f in st
            if BB.contains(shape(f['geometry']))]
json.dump(out, open('/home/user/dating/basemap.json', 'w'), separators=(',', ':'))
for k, v in out.items():
    print(k, len(json.dumps(v)) if isinstance(v, (str, list)) else v)
