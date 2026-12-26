#!/usr/bin/env python3
"""Draws background.svg for the installer window: the app's dots, its name, and the Wiring cable from the app to Applications.
Positions match bundle.macOS.dmg in tauri.conf.json (icons at 174,174 and 486,174, on the dots; 128 px icons).
Render background.svg at 660x400 and 1320x800, then: tiffutil -cathidpicheck 1x.png 2x.png -out background.tiff"""
import math, pathlib
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont  # needs: pip install fonttools brotli
from fontTools.varLib.instancer import instantiateVariableFont
Y, APP, FOLDER = 174, 174, 486
# Inside their 128 px the app picture is 104 wide and the folder 118. The plugs meet those edges, and the pins run on under the icons.
LEFT, RIGHT = APP + 52 + 18, FOLDER - 59 - 18
X0, X1, SAG, N = LEFT + 10, RIGHT - 10, 26, 240

def point(t, side):
    # Offset across the cable, not straight down, so the twist stays even on the slopes.
    dx, dy = X1 - X0, SAG * 4 * (1 - 2 * t)
    l = math.hypot(dx, dy); off = side * 4.2 * math.sin(t * math.pi * 9)
    return X0 + dx * t - dy / l * off, Y + SAG * 4 * t * (1 - t) + dx / l * off

def strand(side, a=0.0, b=1.0):
    n = max(2, round(N * (b - a)))
    return "M" + "L".join("%.2f %.2f" % point(a + (b - a) * i / n, side) for i in range(n + 1))

def wire(side, color, a=0.0, b=1.0):
    d = strand(side, a, b)
    return f'<path d="{d}" stroke="#ececE8" stroke-width="6.5"/><path d="{d}" stroke="{color}" stroke-width="4"/>'

LIGHT, DARK = "#ff5a1f", "#c2410c"
# Swap which strand is on top at each crossing.
cable = wire(1, DARK) + wire(-1, LIGHT)
for k in range(1, 9, 2):
    cable += wire(1, DARK, (k - 0.5) / 9, (k + 0.5) / 9)

def plug(x, d):  # d: which way the pins point
    pins = "".join(f'<rect x="{x + d * 12 - (9 if d < 0 else 0)}" y="{Y + o - 1.5}" width="9" height="3" fill="#a8a8a2"/>' for o in (-6, 0, 6))
    return pins + (f'<rect x="{x - 12}" y="{Y - 14}" width="24" height="28" rx="5" fill="#1b1b1a"/>'
                   f'<rect x="{x - 7}" y="{Y - 9}" width="14" height="18" rx="2" fill="#f5f5f3"/>'
                   + "".join(f'<rect x="{x - 4}" y="{Y + o - 1}" width="8" height="2" fill="#a8a8a2"/>' for o in (-5, 0, 5)))

# The name in the app's own face, as outlines, small and centred above the cable. The dot of the i is orange.
FONT = pathlib.Path(__file__).parents[2] / "node_modules/@fontsource-variable/victor-mono/files/victor-mono-latin-wght-normal.woff2"
font = instantiateVariableFont(TTFont(FONT), {"wght": 400})
glyphs, cmap, NAME, SIZE, BASE = font.getGlyphSet(), font.getBestCmap(), "ARGOS Studio", 16, Y - 50
K = SIZE / font["head"].unitsPerEm
STEP = font["hmtx"][cmap[ord("A")]][0] * K
MID = (X0 + X1) / 2
START = MID - STEP * len(NAME) / 2

def contours(ch):
    rec, out = DecomposingRecordingPen(glyphs), []
    glyphs[cmap[ord(ch)]].draw(rec)
    for op in rec.value:
        if op[0] == "moveTo": out.append([])
        out[-1].append(op)
    return out

def path(ops, i, color):
    pen = SVGPathPen(glyphs, lambda v: "%g" % round(v, 1))
    for name, args in ops: getattr(pen, name)(*args)
    return f'<path transform="translate({START + STEP * i:.2f} {BASE}) scale({K:.5f} {-K:.5f})" fill="{color}" d="{pen.getCommands()}"/>'

def low(c):
    return min(p[1] for _, args in c for p in args if p)

# Whole dots are left out behind the name, so none is cut by a letter.
title = f'<rect x="{START - 9:.1f}" y="{BASE - 18}" width="{STEP * len(NAME) + 18:.1f}" height="24" fill="#ececE8"/>'
for i, ch in enumerate(NAME):
    cs = contours(ch)
    dot = [c for c in cs if ch == "i" and low(c) > 550]
    title += path([op for c in cs if c not in dot for op in c], i, "#141414")
    if dot:  # drawn as a circle, a little larger than the font's, so the orange shows at this size
        pts = [p for _, args in dot[0] for p in args if p]
        cx = (min(p[0] for p in pts) + max(p[0] for p in pts)) / 2
        title += f'<circle cx="{START + STEP * i + cx * K:.2f}" cy="{BASE - low(dot[0]) * K - 1.8:.2f}" r="2" fill="{LIGHT}"/>'

pathlib.Path(__file__).with_name("background.svg").write_text(
    '<svg xmlns="http://www.w3.org/2000/svg" width="660" height="400" viewBox="0 0 660 400">'
    '<defs><pattern id="d" width="24" height="24" patternUnits="userSpaceOnUse"><circle cx="6" cy="6" r="1" fill="#b4b4ad"/></pattern></defs>'
    '<rect width="660" height="400" fill="#ececE8"/><rect width="660" height="400" fill="url(#d)"/>'
    f'{title}'
    f'<g fill="none" stroke-linejoin="round">{cable}</g>{plug(LEFT, -1)}{plug(RIGHT, 1)}</svg>')
