#!/usr/bin/env python3
"""Draws the leg of the Motion tab from its CAD.

    uv run --python 3.12 --with cadquery-ocp --with numpy --with shapely scripts/leg_from_cad.py SHOULDER.step src/gait/leg.cad.ts

It reads the STEP file of the front left shoulder, sorts every body to the link it moves with, works out what you see of
each link from the outside (front to the left), and writes that as SVG paths. Nothing is drawn by hand. The ab/adduction
drive and the ODrives are left out. If the CAD moves or a link changes, set HINGE below; the script stops when the links
don't fit it. Takes about half a minute.
"""
import collections, json, math, sys
import numpy as np, shapely
from shapely import STRtree, affinity
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.ops import polygonize
from OCP.BRep import BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.collections import Sequence_TDF_Label
from OCP.GeomAbs import GeomAbs_Cylinder
from OCP.Quantity import Quantity_Color
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED, TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import XCAFDoc_ColorType, XCAFDoc_DocumentTool, XCAFDoc_ShapeTool

# ---------------------------------------------------------------- the shoulder
# The hinge direction in the file, towards the viewer, and the hinges in side-view millimetres (x to the rear, y up).
W = np.array([0, 0.048707602, 0.99881308]); W /= np.linalg.norm(W)
U = np.array([1.0, 0, 0]); UP = np.cross(W, U); VIEW = np.array([U, UP, W])
HINGE = {"O": (-345.8038, 40.4719), "K": (-244.1132, -55.7520), "C": (-303.8331, 131.2379), "R": (-217.6622, 40.6863), "P1": (-392.5538, 96.4178), "P2": (-299.0538, 96.4178), "F": (-360.63, -192.96)}
P = {k: np.array(v) - np.array(HINGE["O"]) for k, v in HINGE.items()} # O hip, K knee, C crank pin, R rod pin, F foot, P1 and P2 the motors
DRUM_R, FOOT_R = 64.41, 27.5
FRAME = {"frame": ("O", None), "thigh": ("O", "K"), "crank": ("O", "C"), "rod": ("C", "R"), "shin": ("K", "F"), "pin1": ("P1", None), "pin2": ("P2", None)}
LINK = {k: float(np.linalg.norm(P[a] - P[b])) for k, (a, b) in {"thigh": "OK", "shin": "KF", "crank": "OC", "backArm": "KR", "rod": "CR"}.items()}
angle = lambda v: math.atan2(v[1], v[0])
OFFSET = angle(P["R"] - P["K"]) - angle(P["F"] - P["K"])
# What the joints allow, in degrees and with some to spare (argos.yaml). What no pose in here shows is left out.
THIGH, CRANK = (-116, 18), (-9, 119)

# ---------------------------------------------------------------- reading
Body = collections.namedtuple("Body", "name group shape color")
def read(file):
    doc = TDocStd_Document(TCollection_ExtendedString("XmlOcaf")); r = STEPCAFControl_Reader(); r.SetNameMode(True); r.SetColorMode(True); r.ReadFile(file); r.Transfer(doc)
    st, ct, out = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main()), XCAFDoc_DocumentTool.ColorTool_s(doc.Main()), []
    def name(l): n = TDataStd_Name(); return n.Get().ToExtString() if l.FindAttribute(TDataStd_Name.GetID_s(), n) else ""
    def color(l, s=None):
        c = Quantity_Color()
        for k in (XCAFDoc_ColorType.XCAFDoc_ColorSurf, XCAFDoc_ColorType.XCAFDoc_ColorGen):
            if ct.GetColor_s(l, k, c) or (s is not None and ct.GetColor(s, k, c)): return c.Red(), c.Green(), c.Blue()
    def walk(l, loc, group, col):
        ref = TDF_Label(); real = l
        if XCAFDoc_ShapeTool.IsReference_s(l): XCAFDoc_ShapeTool.GetReferredShape_s(l, ref); real = ref; loc = loc.Multiplied(XCAFDoc_ShapeTool.GetLocation_s(l))
        n = name(l) or name(real); col = color(l) or color(real) or col
        if XCAFDoc_ShapeTool.IsAssembly_s(real):
            kids = Sequence_TDF_Label(); XCAFDoc_ShapeTool.GetComponents_s(real, kids)
            for i in range(1, kids.Length() + 1): walk(kids.Value(i), loc, group + [n], col)
            return
        ex = TopExp_Explorer(XCAFDoc_ShapeTool.GetShape_s(real), TopAbs_SOLID)
        while ex.More(): s = ex.Current(); out.append(Body(n, group[1] if len(group) > 1 else "", s.Moved(loc), color(real, s) or col or (0, 0, 0))); ex.Next()
    roots = Sequence_TDF_Label(); st.GetFreeShapes(roots)
    for i in range(1, roots.Length() + 1): walk(roots.Value(i), TopLoc_Location(), [], None)
    return out
def faces(s):
    ex = TopExp_Explorer(s, TopAbs_FACE)
    while ex.More(): yield TopoDS.Face(ex.Current()); ex.Next()
def seats(s):
    """Round faces along the hinge direction: which hinge they are on, and their radii."""
    out = collections.defaultdict(set)
    for f in faces(s):
        a = BRepAdaptor_Surface(f)
        if a.GetType() != GeomAbs_Cylinder: continue
        c = a.Cylinder(); d = c.Axis().Direction(); p = c.Axis().Location(); q = VIEW @ [p.X(), p.Y(), p.Z()]
        if abs(np.dot([d.X(), d.Y(), d.Z()], W)) < 0.9999: continue
        for k, h in HINGE.items():
            if math.hypot(q[0] - h[0], q[1] - h[1]) < 0.05: out[k].add(round(c.Radius(), 1))
    return out
def triangles(s, fine):
    """Every face as triangles in side view, hip axis at 0. z comes towards you."""
    BRepMesh_IncrementalMesh(s, 0.015 if fine else 0.04, False, 0.12 if fine else 0.35, True); out = []
    for f in faces(s):
        L = TopLoc_Location(); T = BRep_Tool.Triangulation_s(f, L)
        if T is None: continue
        tr = L.Transformation(); v = np.array([[p.X(), p.Y(), p.Z()] for p in (T.Node(j).Transformed(tr) for j in range(1, T.NbNodes() + 1))]) @ VIEW.T - [*HINGE["O"], 0]
        g = np.array([T.Triangle(j).Get() for j in range(1, T.NbTriangles() + 1)]) - 1; out.append(v[g[:, ::-1] if f.Orientation() == TopAbs_REVERSED else g])
    return out

# ---------------------------------------------------------------- which body goes where
def material(b):
    c = tuple(round(v, 1) for v in b.color)
    if b.name in ("Rotor", "Stator", "Shaft_Adapter"): return "copper" if c == (0.5, 0.1, 0.0) else "bell" if c == (0.6, 0.3, 0.0) else "steel" if c[0] > 0.8 else "dark"
    if "Pattern" in b.name: return "ball"
    return "dark" if c == (0, 0, 0) else "steel"
def sort(bodies):
    """Layers from back to front: name, what it moves with, and its bodies with their material."""
    L = collections.defaultdict(list); rods, plates = [], []
    def points(b): t = triangles(b.shape, False); return np.concatenate(t).reshape(-1, 3) if t else None
    for b in bodies:
        if b.group.startswith(("ODrive", "EAGLEPOWER")) or "Cover" in b.name: continue
        own = not b.name.startswith("Bearing") and (b.name.startswith("=>") or b.name.startswith("ATLAS")); s = seats(b.shape) if own or b.name.startswith("Bearing") or b.group.startswith("Bearing") or b.name in ("Rotor", "Stator", "Shaft_Adapter") else {}; on = set(s)
        if own:
            r = {k: max(v) for k, v in s.items() if not (k[0] == "P" and max(v) > 40)}; on = set(r) # the end caps of the ab/adduction are round about a motor, too
            drum = abs(r.get("O", 0) - DRUM_R) < 0.1
            if {"C", "R"} <= on: rods.append(b)
            elif {"P1", "P2", "O"} <= on: plates.append(b)
            elif {"O", "K"} <= on: L["thigh" if drum else "front"].append((b, "print"))
            elif {"O", "C"} <= on: L["crank"].append((b, "print"))
            elif {"K", "R"} <= on: L["shin"].append((b, "print"))
            elif drum: L["drum"].append((b, "print"))
            elif "P1" in on: L["pin1"].append((b, "wheel"))
            elif "P2" in on: L["pin2"].append((b, "wheel" if b.name.startswith("ATLAS") or r["P2"] > 15 else material(b)))
            elif "O" in on: L["hub"].append((b, "steel"))
        elif b.name in ("Rotor", "Stator", "Shaft_Adapter"):
            near = "1" if abs(points(b)[:, 0].mean() - P["P1"][0]) < 30 else "2"
            L["stator" if b.name == "Stator" else "rotor" + near].append((b, material(b)))
        elif b.group.startswith("Bearing 3x10x4"):
            m = points(b).mean(0)
            if np.hypot(*m[:2]) < 75: L["thigh" if m[2] > -60 else "drum"].append((b, "steel")) # the cable turns over these; the others belong to the ab/adduction
        else:
            m = points(b)
            if m is None: continue
            c = (m.min(0) + m.max(0))[:2] / 2; near = min(P, key=lambda k: np.hypot(*(P[k] - c)) if k != "F" else 1e9); size = np.ptp(m[:, 0])
            if np.hypot(*(P[near] - c)) > 40 or (near == "O" and np.hypot(*c) > 36) or b.group.startswith("Bearing 30x42x7") and near != "K": continue
            L[{"O": "thigh", "K": "shin", "R": "shin", "C": "crank", "P1": "plate", "P2": "pin2"}[near]].append((b, material(b)))
    top = lambda b: np.concatenate(triangles(b.shape, True))[:, :, 2].max()
    for l, back, front, m in ((rods, "rodback", "rodfront", "print"), (plates, "hub", "plate", "plate")):
        assert len(l) == 2, f"expected two of {back} and {front}, found {len(l)}: check HINGE"
        l.sort(key=top); L[back].append((l[0], m)); L[front].append((l[1], m))
    order = [("stator", "frame"), ("rotor1", "pin1"), ("rotor2", "pin2"), ("hub", "frame"), ("drum", "crank"), ("pin2", "pin2"), ("plate", "frame"), ("thigh", "thigh"), ("pin1", "pin1"), ("rodback", "rod"), ("crank", "crank"), ("shin", "shin"), ("rodfront", "rod"), ("front", "thigh")]
    for n, _ in order: assert L[n], f"nothing found for {n}: check HINGE"
    return [(n, f, L[n]) for n, f in order]

# ---------------------------------------------------------------- what you see
def tone(n):
    """0 faces you; 1 leans to the light (upper left), 2 sideways, 3 away from it."""
    s = n[:, 0] * -0.55 + n[:, 1] * 0.83; return np.where(n[:, 2] > 0.985, 0, np.where(s > 0.22, 1, np.where(s > -0.22, 2, 3)))
def local(f): a, b = FRAME[f]; x = np.array([1.0, 0]) if b is None else (P[b] - P[a]) / np.linalg.norm(P[b] - P[a]); return P[a], np.array([x, [-x[1], x[0]]])
def shapes(parts, f, grid=1e-3, big=4_000_003):
    """The side view of some bodies as shapes: faces that run into each other are one, a step in depth starts a new one."""
    tri, fa, mat = [], [], []; k = 0
    for b, m in parts:
        for t in triangles(b.shape, m in ("print", "plate", "wheel")): tri.append(t); fa.append(np.full(len(t), k)); mat += [m]; k += 1
    T, fa = np.concatenate(tri), np.concatenate(fa); n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); size = np.linalg.norm(n, axis=1); ok = size > 1e-10; T, fa, n = T[ok], fa[ok], n[ok] / size[ok][:, None]; see = n[:, 2] > 0.02; T, fa, n = T[see], fa[see], n[see]; tn = tone(n)
    o, R = local(f); xy, z = (T[:, :, :2] - o) @ R.T, T[:, :, 2]; q = np.round(xy / grid).astype(np.int64); key = q[:, :, 0] * big + q[:, :, 1]
    # the outline of every face, and of every tone on a curved one: edges that only one of its triangles has
    e = np.concatenate([np.stack([key[:, i], key[:, (i + 1) % 3]], 1) for i in range(3)]); p = np.concatenate([np.stack([q[:, i], q[:, (i + 1) % 3]], 1) for i in range(3)]); ff = np.tile(fa * 4 + tn, 3); s = np.sort(e, 1); alive = s[:, 0] != s[:, 1]; s, p, ff = s[alive], p[alive], ff[alive]
    _, first, cnt = np.unique(np.column_stack([ff, s]), axis=0, return_index=True, return_counts=True); seg = p[first[cnt == 1]]; _, u = np.unique(np.sort(seg[:, :, 0] * big + seg[:, :, 1], 1), axis=0, return_index=True)
    net = shapely.union_all(shapely.linestrings(seg[u] * grid), grid_size=grid); C = np.array(list(polygonize(net.geoms if hasattr(net, "geoms") else [net])), dtype=object); C = C[shapely.area(C) > 2e-4]; tree = STRtree(shapely.polygons(xy))
    def top(at):
        """The triangle on top at each spot, and its height there."""
        i, j = tree.query(shapely.points(at), predicate="intersects"); a, b, c, w = xy[j, 0], xy[j, 1], xy[j, 2], at[i]; d = (b[:, 1] - c[:, 1]) * (a[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0]) * (a[:, 1] - c[:, 1]); d = np.where(np.abs(d) < 1e-14, 1e-14, d)
        l1 = ((b[:, 1] - c[:, 1]) * (w[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0]) * (w[:, 1] - c[:, 1])) / d; l2 = ((c[:, 1] - a[:, 1]) * (w[:, 0] - c[:, 0]) + (a[:, 0] - c[:, 0]) * (w[:, 1] - c[:, 1])) / d; h = l1 * z[j, 0] + l2 * z[j, 1] + (1 - l1 - l2) * z[j, 2]
        order = np.lexsort((h, i)); t, H = np.full(len(at), -1), np.full(len(at), np.nan); last = np.append(np.nonzero(np.diff(i[order]))[0], len(order) - 1); best = order[last]; t[i[best]] = j[best]; H[i[best]] = h[best]; return t, H
    t, zt = top(shapely.get_coordinates(shapely.point_on_surface(C))); see = t >= 0; C, t, zt = C[see], t[see], zt[see]; side = collections.defaultdict(list)
    for i, g in enumerate(C):
        for r in (g.exterior, *g.interiors):
            c = np.round(np.asarray(r.coords) / grid).astype(np.int64)
            for a, b in zip(map(tuple, c[:-1]), map(tuple, c[1:])):
                if a != b: side[(a, b) if a < b else (b, a)].append(i)
    # every edge two pieces share: how high each side is right there
    sh = [(k, l) for k, l in side.items() if len(l) == 2 and l[0] != l[1]]; E = np.array([k for k, _ in sh], float).reshape(-1, 4) * grid; I = np.array([l for _, l in sh]).reshape(-1, 2); mid, dd = (E[:, :2] + E[:, 2:]) / 2, E[:, 2:] - E[:, :2]; L = np.hypot(*dd.T); off = np.column_stack([-dd[:, 1], dd[:, 0]]) / L[:, None] * np.minimum(0.006, L * 0.4)[:, None]
    (ta, za), (tb, zb) = top(mid + off), top(mid - off); plus = shapely.contains(C[I[:, 0]], shapely.points(mid + off)); rise = np.where(plus, za - zb, zb - za); fine = (ta >= 0) & (tb >= 0); root = list(range(len(C)))
    def find(i):
        while root[i] != i: root[i] = root[root[i]]; i = root[i]
        return i
    pair = collections.defaultdict(lambda: [0.0, 0.0])
    for (i, j), l, r in zip(I[fine], L[fine], rise[fine]): v = pair[(min(i, j), max(i, j))]; v[0] += l; v[1] += l * (abs(r) > 0.25)
    for (i, j), (l, s) in pair.items():
        if s < 0.5 * l: root[find(int(i))] = find(int(j))
    groups, out = collections.defaultdict(list), []
    for i in range(len(C)): groups[find(i)].append(i)
    for l in groups.values():
        a = shapely.area(C[l])
        if a.sum() < 0.15: continue
        tones = collections.defaultdict(list)
        for i in l: tones[(mat[fa[t[i]]], int(tn[t[i]]))].append(C[i])
        thin = {k: g for k, v in tones.items() if (g := shapely.union_all(v, grid_size=grid).buffer(-0.035, quad_segs=2).buffer(0.035, quad_segs=2)).area > 0.12}
        out.append({"poly": shapely.union_all(C[l], grid_size=grid), "z": float((zt[l] * a).sum() / a.sum()), "tones": thin})
    return out

# ---------------------------------------------------------------- what no pose shows
def circles(p0, r0, p1, r1):
    d = p1 - p0; D = math.hypot(*d)
    if D < 1e-9 or D > r0 + r1 or D < abs(r0 - r1): return []
    a = (r0 * r0 - r1 * r1 + D * D) / (2 * D); h = math.sqrt(max(r0 * r0 - a * a, 0)); m = p0 + d * a / D; n = np.array([-d[1], d[0]]) / D; return [m + n * h, m - n * h]
cross = lambda a, b: a[0] * b[1] - a[1] * b[0]
def pose(F):
    F, O = np.asarray(F, float), np.zeros(2); K = next((k for k in circles(O, LINK["thigh"], F, LINK["shin"]) if cross(F, k) > 0), None)
    if K is None: return None
    s = angle(F - K) + OFFSET; R = K + LINK["backArm"] * np.array([math.cos(s), math.sin(s)]); C = next((c for c in circles(O, LINK["crank"], R, LINK["rod"]) if cross(R, c) > 0), None)
    return None if C is None else {**P, "O": O, "K": K, "C": C, "R": R, "F": F}
def moved(g, f, p, back=False):
    a, b = FRAME[f]; o = p[a]; t = 0.0 if b is None else angle(p[b] - o); c, s = math.cos(t), math.sin(t)
    return affinity.affine_transform(g, [c, s, -s, c, -(c * o[0] + s * o[1]), s * o[0] - c * o[1]] if back else [c, -s, s, c, o[0], o[1]])
def lean(layers):
    """Drops what is always covered. layers: [(name, frame, shapes)]"""
    solid = lambda g: shapely.make_valid(g).buffer(0)
    for name, _, S in layers: # flanges, collar and back plate stand behind the housing plate
        z = {"pin1": -40, "pin2": -80, "hub": -100}.get(name)
        if z is not None: S[:] = [s for s in S if s["z"] > z]
    sil = [shapely.union_all([s["poly"].buffer(0) for s in S]).buffer(0.05, quad_segs=2).simplify(0.12).buffer(-0.2, quad_segs=2).simplify(0.05) for _, _, S in layers]; hidden = [None] * len(layers); n = 0
    for x in range(-240, 241, 40):
        for y in range(-300, 31, 40):
            p = pose((x, y))
            if not p or not THIGH[0] < math.degrees(angle(p["K"])) < THIGH[1] or not CRANK[0] < math.degrees(angle(p["C"])) < CRANK[1]: continue
            over = None; n += 1
            for k in reversed(range(len(layers))):
                g = solid(moved(sil[k], layers[k][1], p))
                if over is not None: h = solid(moved(over, layers[k][1], p, True)); hidden[k] = h if hidden[k] is None else solid(shapely.intersection(hidden[k], h)).simplify(0.05)
                over = g if over is None else solid(shapely.union(over, g))
    assert n > 20, "too few poses close: check HINGE"
    plate = sil[[l[0] for l in layers].index("plate")]
    for k, (name, _, S) in enumerate(layers):
        if name.startswith("rotor"): hidden[k] = Point(0, 0).buffer(plate.exterior.distance(Point(P["P" + name[-1]])) - 0.5) # it turns, so only what a whole circle hides is gone
        H = hidden[k].buffer(-0.4) if hidden[k] is not None and not hidden[k].is_empty else None; keep = []
        for s in S:
            if H is not None and shapely.contains(H, s["poly"]): continue
            if H is not None: s["tones"] = {m: g for m, g in s["tones"].items() if not shapely.contains(H, g)}
            if H is not None and name in ("stator", "rotor1", "rotor2", "drum", "thigh") and shapely.intersection(H, s["poly"], grid_size=0.001).area > 0.35 * s["poly"].area: # mostly out of sight: keep the rest
                cut = H.simplify(0.2); s["poly"] = shapely.difference(s["poly"], cut, grid_size=0.001); s["tones"] = {m: q for m, g in s["tones"].items() if (q := shapely.difference(g, cut, grid_size=0.001)).area > 0.1}
            if s["tones"]: keep.append(s)
        S[:] = keep

# ---------------------------------------------------------------- writing: lines and true arcs, hundredths of a millimetre
TOL = 0.02 # how far a line written may be from the CAD's, mm
def clean(g, gap=0.03, least=0.08):
    """Hair-thin gaps closed and crumbs gone."""
    g = g.buffer(gap, quad_segs=2, join_style="mitre").buffer(-gap, quad_segs=2, join_style="mitre"); return MultiPolygon([Polygon(p.exterior, [r for r in p.interiors if Polygon(r).area > least]).simplify(0.002) for p in (g.geoms if hasattr(g, "geoms") else [g]) if not p.is_empty and p.area >= least and not p.buffer(-0.05).is_empty])
def fits(v):
    """One line or arc through a run of points: ("l",) or ("a", radius, large, counterclockwise)."""
    a, b = v[0], v[-1]; L = math.hypot(*(b - a)); n = np.array([-(b - a)[1], (b - a)[0]]) / max(L, 1e-12)
    if L > 1e-6 and np.abs((v[1:-1] - a) @ n).max(initial=0) < TOL / 2: return ("l",)
    if len(v) < 4: return None
    c = v[len(v) // 2]; d = 2 * (a[0] * (c[1] - b[1]) + c[0] * (b[1] - a[1]) + b[0] * (a[1] - c[1]))
    if abs(d) < 1e-9: return None
    s, t, u = a @ a, c @ c, b @ b; o = np.array([(s * (c[1] - b[1]) + t * (b[1] - a[1]) + u * (a[1] - c[1])) / d, (s * (b[0] - c[0]) + t * (a[0] - b[0]) + u * (c[0] - a[0])) / d]); r = math.hypot(*(a - o))
    if r > 3000 or np.abs(np.hypot(*(v - o).T) - r).max() > TOL: return None
    w = v - o; t = np.unwrap(np.arctan2(w[:, 1], w[:, 0])); d = np.diff(t); span = t[-1] - t[0]
    if not (np.all(d > -1e-9) or np.all(d < 1e-9)) or abs(span) > 5.9 or r * (1 - math.cos(min(np.abs(d).max(), math.pi) / 2)) > TOL * 1.5: return None # a chord this long is a real edge
    return ("a", r, abs(span) > math.pi, span > 0)
def runs(c, end):
    i = 0
    while i < end:
        best, j, step = ("l",), i + 1, 2
        while i + step <= end: # as far as one arc or line goes
            f = fits(c[i:i + step + 1])
            if f: best, j = f, i + step
            elif step > (j - i) + 6: break
            step += 1
        yield best, c[j]; i = j
def num(v): s = f"{v / 100:.2f}".rstrip("0").rstrip("."); s = "0" if s in ("", "-0") else s; return s.replace("0.", ".", 1) if s.lstrip("-").startswith("0.") else s
def join(*v):
    s = ""
    for x in v: s += x if not s or x.startswith("-") else " " + x
    return s
at = lambda p: (int(round(p[0] * 100)), int(round(-p[1] * 100)))
def trace(c, end):
    x, y = at(c[0]); s = f"M{join(num(x), num(y))}"; last = ""
    for f, to in runs(c, end):
        X, Y = at(to); dx, dy = X - x, Y - y; x, y = X, Y
        if not (dx or dy): continue
        if f[0] == "l": t = join(num(dx), num(dy)); s += "l" + t if last != "l" else t if t.startswith("-") else " " + t
        else: R = num(int(round(f[1] * 100))) if f[1] < 100 else str(int(round(f[1]))); s += f"a{join(R, R)} 0 {int(f[2])} {int(not f[3])} {join(num(dx), num(dy))}"
        last = f[0]
    return s
def path(g):
    out = []
    for p in g.geoms:
        for r in (p.exterior, *p.interiors):
            c = np.asarray(r.coords)[:-1]; m = c.mean(0); d = np.hypot(*(c - m).T)
            if len(c) > 7 and np.ptp(d) < TOL * 1.5: x, y = at(m); R = int(round(d.mean() * 100)); q, a = "0" if r.is_ccw else "1", f"a{join(num(R), num(R))} 0 1 "; out.append(f"M{join(num(x - R), num(y))}{a}{q} {join(num(2 * R), '0')}{a}{q}{join(num(-2 * R), '0')}z"); continue
            e = np.roll(c, -1, 0) - c; t = np.arctan2(e[:, 1], e[:, 0]); k = int(np.abs((t - np.roll(t, 1) + math.pi) % (2 * math.pi) - math.pi).argmax()); out.append(trace(np.concatenate([c[k:], c[:k + 1]]), len(c)) + "z") # from its sharpest corner round
    return "".join(out)
def strings(g):
    l = [LineString(x.coords) for x in shapely.get_parts(shapely.get_parts(g)) if x.geom_type in ("LineString", "LinearRing") and not x.is_empty]; return [x for x in shapely.get_parts(shapely.line_merge(shapely.multilinestrings([l]))[0]) if not x.is_empty] if l else []
INKS = ["bell", "dark", "copper", "plate", "steel", "ball", "wheel", "print"]
def layer(S):
    base, tones, crease = collections.defaultdict(list), collections.defaultdict(list), []
    for s in S:
        a = collections.Counter()
        for (m, t), g in s["tones"].items(): a[m] += g.area
        m = a.most_common(1)[0][0]; g = clean(s["poly"])
        if g.is_empty: continue
        base[m].append(g); face = [g for (_, t), g in s["tones"].items() if not t]
        for k, g in s["tones"].items():
            if k != (m, 0) and not (q := clean(g)).is_empty: tones[k].append(q)
        if face and sum(g.area for (_, t), g in s["tones"].items() if t) > 3: # where the flat face breaks into its bevel
            crease += [trace(np.asarray(l.simplify(0.002).coords), len(l.simplify(0.002).coords) - 1) for l in strings(shapely.difference(shapely.union_all(face).boundary, s["poly"].boundary.buffer(0.12))) if l.length > 4]
    many = lambda l: MultiPolygon([p for g in l for p in g.geoms]); sil = clean(shapely.union_all([g.buffer(0.02) for l in base.values() for g in l]).buffer(-0.02).simplify(0.05))
    return {"fill": [[m, path(many(base[m]))] for m in INKS if m in base], "tone": [[m, t, path(many(tones[(m, t)]))] for m in INKS for t in range(4) if (m, t) in tones], "crease": "".join(crease), "shade": path(MultiPolygon([Polygon(p.exterior, [h for h in p.interiors if Polygon(h).area > 60]) for p in sil.geoms if p.area > 40]))} # through a window light falls, a screw hole stays dark
def cable(S):
    """The rim of the thigh's drum, out over the lip at both ends: there the cable lies in its grooves."""
    T = shapely.union_all([s["poly"] for s in S]).buffer(0.05).buffer(-0.05); T = max(T.geoms, key=lambda p: p.area) if hasattr(T, "geoms") else T; c = np.asarray(T.exterior.coords)[:-1]; r = np.hypot(*c.T); n = len(c); rim = np.abs(r - DRUM_R) < 0.25; k = np.nonzero(~rim)[0]; a = k[np.argmax(np.diff(np.append(k, k[0] + n)))] + 1; b = a
    while rim[b % n]: b += 1
    while r[(a - 1) % n] >= r[a % n] - 0.02 and r[(a - 1) % n] < 69.2: a -= 1
    while r[b % n] >= r[(b - 1) % n] - 0.02 and r[b % n] < 69.2: b += 1
    v = np.asarray(LineString([c[i % n] for i in range(a, b)]).simplify(0.002).coords); return trace(v, len(v) - 1)

def main(step, out):
    layers = sort(read(step)); print("bodies:", {n: len(b) for n, _, b in layers}, flush=True)
    layers = [(n, f, shapes(b, f)) for n, f, b in layers]; line = cable(next(S for n, _, S in layers if n == "thigh")); lean(layers); q = lambda v: json.dumps(v, separators=(",", ":")); made = [(n, f, layer(S)) for n, f, S in layers if S]
    body = lambda l: f'fill: {q(l["fill"])}, tone: {q(l["tone"])}, crease: {q(l["crease"])}, shade: {q(l["shade"])}'; xy = lambda p: f"{{ x: {p[0]:.3f}, y: {p[1]:.3f} }}"; deg = (math.degrees(OFFSET) + 180) % 360 - 180
    text = f'''// The leg as its CAD shows it from the outside, front to the left. Generated from the STEP file of the front left shoulder
// by scripts/leg_from_cad.py. Do not edit by hand.
// Millimetres. Each layer lies in its link's own frame: from the link's first hinge along the line to its second one, y down.

/** What a surface is made of. */
export type Ink = "print" | "plate" | "wheel" | "steel" | "ball" | "dark" | "bell" | "copper";
/** What a layer moves with. pin1 and pin2 are the motors of hip and knee with the pinions on them. */
export type Link = "frame" | "thigh" | "crank" | "rod" | "shin" | "pin1" | "pin2";
/** tone: 1 leans to the light, 2 sideways, 3 away from it, 0 faces you. crease: where a face breaks into its bevel. shade: the outline that casts the shadow. */
export type Layer = {{ name: string; on: Link; fill: [Ink, string][]; tone: [Ink, number, string][]; crease: string; shade: string }};

/** Hinge to hinge, and the angle of the back arm past the shin. */
export const LINKS = {{ {", ".join(f"{k}: {round(v, 1):g}" for k, v in LINK.items())}, offsetDeg: {round(deg, 1):g} }};
export const FOOT_R = {FOOT_R};
/** Where the motors sit, from the hip axis. y up. */
export const PINS = {{ pin1: {xy(P["P1"])}, pin2: {xy(P["P2"])} }};
/** The cable in the grooves around the thigh's drum, in the thigh's frame, and around the hip pinion. */
export const CABLE = {q(line)};
export const PINION_R = 9.2;

/** Both motors are the same. */
const ROTOR: Pick<Layer, "fill" | "tone" | "crease" | "shade"> = {{ {body(next(l for n, _, l in made if n == "rotor1"))} }};
/** Back to front. */
export const LAYERS: Layer[] = [
''' + "\n".join(f'  {{ name: "{n}", on: "{f}", {"...ROTOR" if n.startswith("rotor") else body(l)} }},' for n, f, l in made) + "\n];\n"
    open(out, "w").write(text); print(f"{out}: {len(text) // 1024} KB, links {({k: round(v, 2) for k, v in LINK.items()})}")

if __name__ == "__main__":
    if len(sys.argv) != 3: sys.exit(__doc__)
    main(*sys.argv[1:])
