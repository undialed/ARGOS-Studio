# Paw: move the weight off a foot, then wave it
from argos import *

body(0.8, forward=-25, left=-25)

def wave(t):
    s = math.sin(2 * math.pi * t)
    return {"forward": -25, "left": -25,
            "FL": (25 + 15 * s, 40 + 15 * s)}

follow(4, wave)
feet(0.5)
stand(1)
