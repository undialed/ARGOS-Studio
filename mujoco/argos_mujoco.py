# /// script
# requires-python = ">=3.10"
# dependencies = ["mujoco==4.2.0"]
# ///
"""Plays an ARGOS program in desktop MuJoCo, with the app's own robot, leg math and balance.

    uv run argos_mujoco.py examples/walk.py                      open MuJoCo and play it
    uv run argos_mujoco.py examples/walk.py --gait my.gait.json  with a foot path saved from Motion
    uv run argos_mujoco.py examples/walk.py --check              no window, just say how it went

Save the program while MuJoCo is open and it starts over with the new moves. Backspace in MuJoCo
starts over too, and Space pauses. The camera follows the robot: drag to orbit, scroll to zoom.
Simulation only: nothing here talks to a motor.

argos.py lists the moves a program can use. argos.json holds the MuJoCo model and every number; the app
writes it. The rest is a port of src/sim/sim.ts and sequence.ts; mujoco/parity.test.ts holds them together.
"""
import argparse
import copy
import json
import math
import os
import sys
import time
import traceback
import xml.etree.ElementTree as ET
from pathlib import Path

import mujoco

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.dont_write_bytecode = True
import argos  # noqa: E402  the moves a program can use

LEGS = ["FL", "FR", "RL", "RR"]
TAU = 2 * math.pi


def clamp(x, m):
    return max(-m, min(m, x))


def smooth(x):
    t = max(0.0, min(1.0, x))
    return t * t * (3 - 2 * t)


# ---- leg math. x to the rear, y up, z to the left; metres and radians, hip at the origin ----
class Leg:
    def __init__(self, p):
        g = p["leg"]
        self.L1, self.L2, self.CR, self.BA, self.PR = g["thigh"], g["shin"], g["crank"], g["back_arm"], g["pushrod"]
        self.off, self.open = math.radians(g["back_arm_offset_deg"]), g["open_angle_max_deg"]
        self.hip, self.knee = p["joints"]["hip"], p["joints"]["knee"]
        self.stand = tuple(p["stand"]["foot"])

    def ik(self, x, y):
        """Foot to linkage: (thigh, crank, knee, rod pin on the shin, crank pin), or None."""
        L1, L2, CR = self.L1, self.L2, self.CR
        d = math.hypot(x, y)
        if d > L1 + L2 - 1e-4 or d < abs(L1 - L2) + 1e-4:
            return None
        a, beta = math.atan2(y, x), math.acos(max(-1, min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))))
        for s in (1, -1):
            kx, ky = L1 * math.cos(a + s * beta), L1 * math.sin(a + s * beta)
            if x * ky - y * kx > 0:
                break
        else:
            return None
        ux, uy, c, s = (x - kx) / L2, (y - ky) / L2, math.cos(self.off), math.sin(self.off)
        rx, ry = kx + self.BA * (ux * c - uy * s), ky + self.BA * (ux * s + uy * c)
        D = math.hypot(rx, ry)
        if D < 1e-9 or D > CR + self.PR or D < abs(CR - self.PR):
            return None
        m = (CR * CR - self.PR * self.PR + D * D) / (2 * D)
        h = math.sqrt(max(CR * CR - m * m, 0))
        for w in (1, -1):
            cx, cy = rx * m / D - w * ry / D * h, ry * m / D + w * rx / D * h
            if rx * cy - ry * cx > 0:
                if (cx - kx) * (ry - ky) - (cy - ky) * (rx - kx) >= 0:
                    return None
                return math.atan2(ky, kx), math.atan2(cy, cx), (kx, ky), (rx, ry), (cx, cy)
        return None

    def turns(self, qt, qc):
        return ((math.degrees(qt) - self.hip["zero_deg"]) / self.hip["deg_per_turn"],
                (math.degrees(qc) - self.knee["zero_deg"]) / self.knee["deg_per_turn"])

    def reach(self, x, y):
        p = self.ik(x, y)
        if not p:
            return "unreachable", None, 0, 0
        h, k = self.turns(p[0], p[1])
        (a, b), (c, d) = self.hip["soft_limits"], self.knee["soft_limits"]
        if not (a <= h <= b and c <= k <= d):
            return "limits", p, h, k
        return ("straight" if math.degrees(p[1] - p[0]) > self.open else "ok"), p, h, k

    def slope(self, x, y):
        """How thigh and crank turn as the foot moves. None near the dead point, where no torque holds the leg up."""
        e = 1e-4
        at, dx, dy = self.ik(x, y), self.ik(x + e, y), self.ik(x, y + e)
        if not (at and dx and dy):
            return None
        a, b, c, d = (dx[0] - at[0]) / e, (dy[0] - at[0]) / e, (dx[1] - at[1]) / e, (dy[1] - at[1]) / e
        det = a * d - b * c
        return None if abs(det) < 10 else (a, c, det)


# ---- foot path from Motion: Bezier curves in mm, timed so the foot meets the ground at walking speed ----
class Arc:
    N = 256

    def __init__(self, curves):
        self.parts, self.total = [], 0.0
        for c in curves:
            lengths, last = [0.0], self.point(c, 0)
            for i in range(1, self.N + 1):
                p = self.point(c, i / self.N)
                lengths.append(lengths[-1] + math.hypot(p[0] - last[0], p[1] - last[1]))
                last = p
            self.parts.append((c, lengths))
            self.total += lengths[-1]

    @staticmethod
    def point(c, t):
        u = 1 - t
        w = (u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t)
        return sum(k * p[0] for k, p in zip(w, c)), sum(k * p[1] for k, p in zip(w, c))

    def at(self, dist):
        d = min(max(dist, 0), self.total)
        for n, (c, ls) in enumerate(self.parts):
            if d <= ls[-1] or n == len(self.parts) - 1:
                lo, hi = 0, self.N
                while hi - lo > 1:
                    mid = (lo + hi) >> 1
                    if ls[mid] < d:
                        lo = mid
                    else:
                        hi = mid
                f = 0 if ls[hi] == ls[lo] else (d - ls[lo]) / (ls[hi] - ls[lo])
                return self.point(c, (lo + (hi - lo) * f) / self.N)
            d -= ls[-1]


class Path_:
    def __init__(self, gait):
        a = gait["anchors"]
        P = lambda p: (p["x"], p["y"])
        plus = lambda p, h: (p["x"] + h["x"], p["y"] + h["y"])
        lo, td = a[0], a[-1]
        if gait.get("stanceFlat", True):
            mix = lambda t: (td["x"] + (lo["x"] - td["x"]) * t, td["y"] + (lo["y"] - td["y"]) * t)
            ground = [P(td), mix(1 / 3), mix(2 / 3), P(lo)]
        else:
            ground = [P(td), plus(td, td["hout"]), plus(lo, lo["hin"]), P(lo)]
        self.stance = Arc([ground])
        self.swing = Arc([[P(s), plus(s, s["hout"]), plus(e, e["hin"]), P(e)] for s, e in zip(a, a[1:])])
        self.T = gait["stepTime"]
        self.Tst = gait["stance"] * self.T
        self.Tsw = self.T - self.Tst
        self.v = self.stance.total / self.Tst
        self.m = min(self.v * self.Tsw, 3 * self.swing.total)

    def at(self, t):
        t = t % self.T
        if t < self.Tst:
            return self.stance.at(self.v * t)
        s = (t - self.Tst) / self.Tsw
        s2, s3 = s * s, s * s * s
        return self.swing.at((s3 - 2 * s2 + s) * self.m + (-2 * s3 + 3 * s2) * self.swing.total + (s3 - s2) * self.m)


def shape(gait, o):
    """The same foot path with another step time, share on the ground, length or height."""
    g = copy.deepcopy(gait)
    a = g["anchors"]
    lo, td = a[0], a[-1]
    g["stepTime"], g["stance"] = o.get("step", g["stepTime"]), o.get("stance", g["stance"])
    base, middle, long = lo["y"], (lo["x"] + td["x"]) / 2, lo["x"] - td["x"]
    kx = ky = 1
    if "length" in o and long:
        kx = o["length"] / long
    if "lift" in o:
        p = Path_(gait)
        top = max(0, *(p.at(i / 200 * gait["stepTime"])[1] - base for i in range(200)))
        if top:
            ky = o["lift"] / top
    for p in a:
        p["x"], p["y"] = middle + (p["x"] - middle) * kx, base + (p["y"] - base) * ky
        for h in (p["hin"], p["hout"]):
            h["x"] *= kx
            h["y"] *= ky
    return g


def check(gait, leg, params):
    """Why the legs can't do this foot path, or None. The same check as Motion."""
    G, path, last, peak = params["gait_limits"], Path_(gait), None, 0
    dt = G["check_dt"]
    for i in range(math.ceil((path.T + dt) / dt) + 1):
        x, y = path.at(i * dt)
        status, _, h, k = leg.reach(x / 1000, y / 1000)
        if status != "ok":
            why = {"unreachable": "out of reach", "limits": "past a joint limit", "straight": "leg too straight to hold weight"}
            return f"{why[status]} at foot ({x:.0f}, {y:.0f}) mm"
        if last:
            peak = max(peak, abs(h - last[0]) / dt, abs(k - last[1]) / dt)
        last = (h, k)
    if G["vel_safety"] * peak > G["vel_margin"] * G["vel_limit"]:
        return f"needs {peak:.1f} motor turns/s, too close to the {G['vel_limit']} limit"


# ---- programs: argos.py lists the moves, this fits them to the foot path and checks them ----
RISE, DOWN, EASE, TICK = 0.5, 0.4, 0.2, 0.01


class Problem(Exception):
    pass


def build(raw, gait, leg, params):
    shapes, moves = {}, []
    for m in raw:
        m = dict(m)
        if "shape" in m:
            key = json.dumps(m["shape"])
            if key not in shapes:
                g = shape(gait, m["shape"])
                shapes[key] = (g, Path_(g))
            m["gait"], m["path"] = shapes[key]
        moves.append(m)
    reachable(moves, leg, params)
    return moves


def reachable(moves, leg, params):
    none = [(0.0, 0.0, 0.0)] * 4
    body, feet, seen = none[0], none, set()
    for m in moves:
        if "gait" in m:
            feet, key = none, (m["line"], json.dumps([m["gait"], body]))
            if key not in seen:
                seen.add(key)
                g = copy.deepcopy(m["gait"])
                for a in g["anchors"]:
                    a["x"] += body[0] * 1000
                    a["y"] += body[1] * 1000
                why = check(g, leg, params)
                if why:
                    raise Problem(f"Line {m['line']}: The legs can't do this {m['name']}: {why}")
            continue
        if m["name"] == "stand":
            body, feet = none[0], none
        body = m.get("body", body)
        feet = m.get("feet", feet)
        if "by" in m:
            body = tuple(a + b for a, b in zip(body, m["by"]))
        for body, *feet in m.get("track", [[body, *feet]]):
            for name, f in zip(LEGS, feet):
                y, z = leg.stand[1] + body[1] + f[1], body[2] + f[2]
                r = leg.reach(leg.stand[0] + body[0] + f[0], -math.hypot(y, z))[0]
                if r != "ok":
                    raise Problem(f"Line {m['line']}: {name} " + ("would be too straight to hold weight" if r == "straight" else "can't reach that") + ". Go less far")


class Player:
    def __init__(self, moves):
        self.moves = [*moves, {"line": moves[-1]["line"], "name": "stand", "time": RISE}]
        self.at, self.t, self.down, self.done = -1, 0.0, 0.0, False
        self.body, self.feet = [0.0] * 3, [[0.0] * 3 for _ in LEGS]
        self.start = (self.body, self.feet)

    def enter(self, c):
        self.at += 1
        self.t = 0.0
        c.boost = 0.0
        if self.at >= len(self.moves):
            self.done = True
            return
        self.start = (list(self.body), [list(f) for f in self.feet])
        m = self.moves[self.at]
        c.turning = m.get("turn", 0.0)
        self.down = DOWN if "gait" in m and any(x for f in self.feet for x in f) else 0.0
        if "gait" not in m:
            c.gait(None, "stand")
        elif not self.down:
            c.gait(m, "walk")

    def step(self, c):
        if self.done:
            return
        dt = c.dt
        if self.at < 0 or self.t >= self.moves[self.at]["time"] - dt / 2:
            self.enter(c)
        if self.done:
            return
        m, (body, feet) = self.moves[self.at], self.start
        go = lambda a, b, k: [x + (y - x) * k for x, y in zip(a, b)]
        if self.down > 0:
            self.down = max(0.0, self.down - dt)
            k = 1 - smooth(1 - self.down / DOWN)
            self.feet = [[x * k for x in f] for f in feet]
            if self.down < dt / 2:
                self.down, self.feet = 0.0, [[0.0] * 3 for _ in LEGS]
                c.gait(m, "walk")
        elif c.doing() == ("walk" if "gait" in m else "stand"):
            self.t += dt
            u = self.t / m["time"]
            if "body" in m:
                self.body = go(body, m["body"], smooth(u))
            elif "feet" in m:
                self.feet = [go(f, to, smooth(u)) for f, to in zip(feet, m["feet"])]
            elif "track" in m:
                track = m["track"]
                at = min(self.t / TICK, len(track) - 1)
                i, k = min(int(at), len(track) - 2), smooth(self.t / min(EASE, m["time"]))
                now = [go(p, q, at - i) for p, q in zip(track[i], track[i + 1])]
                self.body, self.feet = go(body, now[0], k), [go(f, to, k) for f, to in zip(feet, now[1:])]
            elif m["name"] == "stand":
                k = smooth(self.t / min(RISE, m["time"]))
                self.body, self.feet = go(body, [0] * 3, k), [go(f, [0] * 3, k) for f in feet]
            elif "by" in m:
                k = min(1.0, u) ** 2
                self.body = [x + d * k for x, d in zip(body, m["by"])]
                c.boost = -2 * m["by"][1] / m["time"] ** 2
        c.moved = [[x + b for x, b in zip(f, self.body)] for f in self.feet]
        c.raised = [max(0.0, min(1.0, f[1] / 0.01)) for f in self.feet]


# ---- balance and motor loops, one step a millisecond ----
class Control:
    def __init__(self, setup, model):
        self.p, self.b, self.robot = setup["params"], setup["balance"], setup["robot"]
        self.S, self.leg, self.model = self.p["sim"], Leg(self.p), model
        self.slant = math.radians(setup["world"]["slope"])
        self.dt = model.opt.timestep
        r = self.robot
        self.mounts = [(e * r["length"] / 2, s * r["width"] / 2) for e, s in ((-1, 1), (-1, -1), (1, 1), (1, -1))]
        hip, knee = (360 / self.p["joints"][j]["deg_per_turn"] for j in ("hip", "knee"))
        self.ratio = [hip, hip, knee]
        self.rest = self.leg.ik(*self.leg.stand)

    def pose(self, d):
        """Put the robot on its feet, parallel to the ground."""
        qt, qc, K, R, C = self.rest
        fx, fy = self.leg.stand
        shin, rod = math.atan2(fy - K[1], fx - K[0]), math.atan2(R[1] - C[1], R[0] - C[0])
        h, s = self.S["foot_radius"] - fy, self.slant
        d.qpos[:7] = [math.sin(s) * h, 0, math.cos(s) * h, math.cos(s / 2), 0, math.sin(s / 2), 0]
        for i in range(4):
            d.qpos[7 + i * 5:12 + i * 5] = [0, qt, shin - qt, qc, rod - qc]
        d.qvel[:] = 0
        d.ctrl[:] = 0

    def reset(self, d, moves):
        self.player = Player(moves)
        zero = lambda: [[0.0, 0.0] for _ in LEGS]
        self.offset, self.lift, self.aim = zero(), zero(), zero()
        self.drift, self.rate, self.grade = [0.0, 0.0], [0.0, 0.0], [0.0, 0.0]
        self.swinging, self.lean = [False] * 4, [0.0] * 4
        self.held = [(*self.leg.stand, 0.0)] * 4
        self.last, self.integral = [], [0.0] * 12
        self.moved, self.raised = [[0.0] * 3 for _ in LEGS], [0.0] * 4
        self.boost = self.turning = self.goal = self.phase = self.blend = 0.0
        self.height = self.b["height"]
        self.pattern, self.walking, self.next, self.path, self.key = "stand", False, None, None, None
        self.period = self.stance = 1.0
        self.order = [0, 0, 0, 0]
        self.speed = 0.0
        self.fell = self.blocked = False
        self.mat = d.xmat[1].tolist()
        self.up = self.upward()
        self.late = [(self.up, self.heading())] * int(self.S["imu_delay"] / self.dt + 0.5)

    def upward(self):
        return self.mat[6], self.mat[8], -self.mat[7]

    def heading(self):
        x, z = self.mat[0], -self.mat[3]
        k = math.hypot(x, z) or 1
        return x / k, z / k

    def doing(self):
        return None if self.next or (not self.walking and self.pattern != "stand") else self.pattern

    def gait(self, m, pattern):
        if pattern == "stand":
            self.walking, self.next = False, None
            return
        g = m["gait"]
        key = (m["order"], g["stance"], g.get("stanceFlat", True), json.dumps(g["anchors"]))
        if self.pattern != "stand" and key != self.key:
            self.next, self.walking = (m, pattern), False  # stand in between, or the feet would jump
            return
        self.next, self.key, self.path, self.order = None, key, m["path"], m["order"]
        a = g["anchors"]
        self.speed = (a[0]["x"] - a[-1]["x"]) / (g["stance"] * g["stepTime"]) / 1000
        self.period, self.stance = g["stepTime"], g["stance"]
        if self.pattern == "stand":
            self.phase = 0.0
        self.pattern, self.walking = pattern, True

    def step(self, d):
        """Call before each physics step. Sets the motor torques."""
        q, v = d.qpos.tolist(), d.qvel.tolist()
        if d.time > 0 and not self.fell:
            above = q[0] * math.sin(self.slant) + q[2] * math.cos(self.slant)
            self.fell = self.upward()[1] < math.cos(math.pi / 4) or above < 0.1
        if self.fell:
            d.ctrl[:] = 0
        else:
            self.player.step(self)
            d.ctrl[:] = self.drive(q, v, *self.plan(v))

    def plan(self, v):
        b, dt, leg = self.b, self.dt, self.leg
        self.late.append((self.upward(), self.heading()))  # the real IMU is late too
        up, felt = self.late.pop(0)
        for i, k in ((0, 0), (1, 2)):
            self.rate[i] += 0.05 * ((up[k] - self.up[k]) / dt - self.rate[i])
            self.grade[i] = clamp(self.grade[i] + b["level"] * up[k] * dt * 1.5, 0.27) if b["on"] else 0.0
        self.up = up
        self.blend = max(0.0, min(1.0, self.blend + (dt if self.walking else -dt)))
        if not self.walking and not self.blend:
            self.pattern = "stand"
            if self.next:
                self.gait(*self.next)
        gait = self.pattern != "stand"
        if gait:
            self.phase = (self.phase + dt / self.period) % 1
        self.height += clamp(b["height"] - self.height, 30 * dt)
        amount = smooth(self.blend)
        hx, hz = self.heading()
        vx, vz, want = v[0], -v[1], -amount * self.speed if gait else 0.0
        self.drift[0] += dt / 0.03 * (vx * hx + vz * hz - want - self.drift[0])
        self.drift[1] += dt / 0.03 * (vz * hx - vx * hz - self.drift[1])
        self.blocked = False
        # Heading to hold: standing feet turn the body, swinging feet reset.
        self.goal += self.turning * amount * dt
        off = math.atan2(felt[1], felt[0]) + self.goal
        off -= TAU * math.floor(off / TAU + 0.5)
        if self.turning and abs(off) > 0.4:
            self.goal -= off - clamp(off, 0.4)
        turn = clamp(1.5 * off, 0.4) * amount if b["on"] else 0.0
        phases = self.order
        share = []
        for i in range(4):
            if not gait:
                share.append(1 - self.raised[i])
                continue
            u, edge = (self.phase + phases[i]) % 1, min(0.12, self.stance / 3)
            w = 0 if u >= self.stance else smooth(min(u, self.stance - u) / edge + 0.05)
            share.append(1 + amount * (w - 1))
        total = sum(share) or 1
        targets, extra = [], []
        for i in range(4):
            fx, fy = leg.stand
            (mx, mz), o = self.mounts[i], self.offset[i]
            if gait:
                u = (self.phase + phases[i]) % 1
                px, py = self.path.at(u * self.period)
                fx, fy = fx + amount * (px / 1000 - fx), fy + amount * (py / 1000 - fy)
                swing = u >= self.stance
                if swing and not self.swinging[i]:
                    self.lift[i] = o
                self.swinging[i] = swing
                half = self.stance * self.period / 2
                sx, sz = -turn * (mz + o[1]), turn * (mx + fx + o[0])
                if not swing:
                    o = [clamp(o[0] + sx * dt, 0.08), clamp(o[1] + sz * dt, 0.08)]
                else:
                    done = (u - self.stance) / (1 - self.stance)
                    s, gain = smooth(done), b["step"] * amount if b["on"] else 0.0
                    if done < 0.65:  # commit to a landing spot before touchdown
                        self.aim[i] = [clamp(gain * self.drift[0] - sx * half, 0.06), clamp(gain * self.drift[1] - sz * half, 0.06)]
                    o = [a + s * (to - a) for a, to in zip(self.lift[i], self.aim[i])]
                self.offset[i] = o
            ox, oy, oz = self.moved[i]
            x, z, y = fx + o[0] + ox, o[1] + oz, fy - self.height / 1000 + oy
            lean = 0.0
            if b["on"]:  # shorten the legs on the high side
                lean = (mx + x) * (b["level"] * up[0] + self.grade[0] + b["damping"] * self.rate[0]) + (mz + z) * (b["level"] * up[2] + self.grade[1] + b["damping"] * self.rate[1])
            self.lean[i] += dt / 0.02 * (clamp(lean, 0.07) - self.lean[i])
            y += self.lean[i]
            long = -math.hypot(y, z)
            status, pose, _, _ = leg.reach(x, long)
            W = b["support"] * self.robot["mass"] * (9.81 + self.boost) * share[i] / total if b["on"] else 0.0
            if status in ("ok", "straight") and leg.slope(x, long):
                ab = math.atan2(-z, -y)
                self.held[i] = (x, long, ab)
                targets += [ab, pose[0], pose[1]]
            else:
                self.blocked = True
                targets += self.last[i * 3:i * 3 + 3] or [0.0, self.rest[0], self.rest[1]]
            extra += self.carry(*self.held[i], W)
        if self.last:
            limit = self.p["gait_limits"]["vel_limit"] * TAU * dt
            targets = [a + clamp(t - a, limit / self.ratio[j % 3]) for j, (t, a) in enumerate(zip(targets, self.last))]
        rates = [(t - a) / dt for t, a in zip(targets, self.last)] or [0.0] * 12
        self.last = targets
        return targets, rates, extra

    def carry(self, x, y, ab, W):
        """Joint torques that press the foot down with W newtons."""
        if not W:
            return [0.0, 0.0, 0.0]
        a, c, det = self.leg.slope(x, y)
        down = -W * math.cos(ab)
        return [W * y * math.sin(ab), down * -c / det, down * a / det]

    def drive(self, q, v, targets, rates, extra):
        """The ODrive's own loops: position error to speed to torque."""
        g, limit, out = self.S["drive_gains"], self.robot["torque"], []
        for j in range(12):
            at, k = j // 3 * 5 + (0, 1, 3)[j % 3], self.ratio[j % 3]
            turns = k / TAU
            speed = clamp(g["pos"] * (targets[j] - q[7 + at]) * turns + rates[j] * turns, self.p["gait_limits"]["vel_limit"])
            error = speed - v[6 + at] * turns
            raw = k * (g["vel"] * error + self.integral[j]) + extra[j]
            if abs(raw) < limit or raw * error < 0:
                self.integral[j] = clamp(self.integral[j] + g["vel_int"] * error * self.dt, limit / k)
            out.append(clamp(raw, limit))
        return out


# ---- balance(), ground() and robot() in a program ----
def obey(setup, told):
    """The setup with what the program sets."""
    say = lambda group: {k: v[0] for k, v in told.get(group, {}).items()}
    ground, robot = say("ground"), say("robot")
    world = {**setup["world"], **{to: ground[k] for k, to in (("grip", "friction"), ("slope", "slope")) if k in ground}}
    robot = {**setup["robot"], **{k: v / 1000 if k in ("length", "width") else v for k, v in robot.items()}}
    new = {**setup, "balance": {**setup["balance"], **say("balance")}, "world": world, "robot": robot}
    if (world, robot) != (setup["world"], setup["robot"]):
        new["xml"] = remodel(setup, world, robot)
    return new


def remodel(setup, world, robot):
    """The same changes src/sim/model.ts makes for another ground or robot."""
    n = lambda *v: " ".join(f"{x:.9f}" for x in v)
    x, l, w = ET.fromstring(setup["xml"]), robot["length"], robot["width"]
    floor = x.find("worldbody/geom[@name='floor']")
    floor.set("euler", n(0, world["slope"], 0))
    floor.set("friction", n(world["friction"], 0.005, 0.0001))
    trunk = x.find("worldbody/body[@name='trunk']")
    box = trunk.find("geom")
    box.set("size", n(l / 2 + 0.03, w / 2 - 0.04, 0.03))
    box.set("mass", n(float(box.get("mass")) + robot["mass"] - setup["robot"]["mass"]))
    for i, leg in enumerate(LEGS):
        trunk.find(f"body[@name='{leg}']").set("pos", n((-l if i < 2 else l) / 2, (w if i % 2 else -w) / 2, 0))
    for motor in x.iter("motor"):
        motor.set("ctrlrange", n(-robot["torque"], robot["torque"]))
    return ET.tostring(x, encoding="unicode")


# ---- running it ----
def run(model, control, moves, trace=None):
    """Play without a window, as fast as it goes."""
    d = mujoco.MjData(model)
    control.pose(d)
    mujoco.mj_forward(model, d)
    control.reset(d, moves)
    rows, tilt = [], 0.0
    while not control.player.done and not control.fell:
        control.step(d)
        mujoco.mj_step(model, d)
        control.mat = d.xmat[1].tolist()
        tilt = max(tilt, math.degrees(math.acos(min(1, control.upward()[1]))))
        if trace is not None and len(rows) < 1e6:
            rows.append([*d.qpos.tolist()[:7], *d.ctrl.tolist()])
    if trace is not None:
        Path(trace).write_text(json.dumps(rows[::50]))
    line = control.player.moves[min(control.player.at, len(control.player.moves) - 1)]["line"]
    how = f"Fell over on line {line}" if control.fell else "Stayed up"
    print(f"{how}. {d.time:.1f} s, {-d.qpos[0] * 1000:.0f} mm forward, {-d.qpos[1] * 1000:.0f} mm left, leaned {tilt:.0f} degrees at most.")
    return 1 if control.fell else 0


def show(model, control, moves, load, files):
    """Open MuJoCo's own window. It steps the physics; we set the torques from inside each step."""
    # The side panels start hidden. Tab and Shift+Tab bring them back.
    from mujoco import viewer

    SETTLE = 5  # steps held in the start pose after a reset, so the leg linkages close quietly
    s = {"last": -1.0, "settle": SETTLE, "moves": moves, "line": 0, "seen": None, "first": True, "look": 0.0}
    stamps = lambda: [f.stat().st_mtime_ns if f.exists() else 0 for f in files]
    s["seen"] = stamps()

    # launch() makes its own camera and keeps it. Give it this one, so it can follow the body.
    camera, make = mujoco.MjvCamera(), mujoco.MjvCamera

    def follow():
        camera.type, camera.trackbodyid = mujoco.mjtCamera.mjCAMERA_TRACKING, 1
        camera.azimuth, camera.elevation, camera.distance = 51, -14, 1.3

    def begin():
        s["settle"], s["last"], s["line"] = SETTLE, -1.0, 0

    def callback(m, d):
        if d.time == s["last"]:
            return  # paused: MuJoCo only redraws
        if time.monotonic() - s["look"] > 0.5:
            s["look"] = time.monotonic()
            now = stamps()
            if now != s["seen"]:
                s["seen"] = now
                try:
                    s["moves"] = load()
                    print("Loaded the new moves", flush=True)
                    begin()
                except (Problem, ValueError, KeyError, OSError) as e:
                    print(f"Kept the old moves. {e}", flush=True)
        if d.time < s["last"]:
            begin()
        if s["settle"]:
            s["settle"] -= 1
            d.time = 0
            control.pose(d)
            if s["first"]:
                follow()
            if not s["settle"]:
                control.reset(d, s["moves"])
                s["first"] = False
            return
        s["last"] = d.time
        control.step(d)
        control.mat = d.xmat[1].tolist()
        p = control.player
        line = 0 if p.done else p.moves[p.at]["line"]
        if line != s["line"]:
            s["line"] = line
            print(f"{d.time:6.1f} s  line {line}  {p.moves[p.at]['name']}" if line else f"{d.time:6.1f} s  done", flush=True)

    def guarded(m, d):
        try:
            callback(m, d)
        except Exception:  # MuJoCo would freeze with its window open
            traceback.print_exc()
            sys.stderr.flush()
            os._exit(1)

    d = mujoco.MjData(model)
    control.pose(d)
    mujoco.mj_forward(model, d)
    control.reset(d, moves)
    mujoco.set_mjcb_control(guarded)
    try:
        print("READY", flush=True)
        mujoco.MjvCamera = lambda: camera
        viewer.launch(model, d, show_left_ui=False, show_right_ui=False)
    finally:
        mujoco.MjvCamera = make
        mujoco.set_mjcb_control(None)


def main():
    here = Path(__file__).resolve().parent
    a = argparse.ArgumentParser(description="Play an ARGOS program in MuJoCo.")
    a.add_argument("program", type=Path)
    a.add_argument("--gait", type=Path, help="foot path saved from Motion (.gait.json)")
    a.add_argument("--setup", type=Path, default=here / "argos.json", help="robot, floor and balance numbers")
    a.add_argument("--check", action="store_true", help="no window, just say how it went")
    a.add_argument("--trace", help=argparse.SUPPRESS)
    o = a.parse_args()
    setup = json.loads(o.setup.read_text())
    leg, now = Leg(setup["params"]), {}

    control = None

    def load():
        gait = json.loads(o.gait.read_text()) if o.gait else setup["gait"]
        if gait.get("version") != 1 or len(gait.get("anchors", [])) < 2:
            raise Problem("Not an ARGOS gait file")
        raw, problem, told = argos.run(o.program.read_text(encoding="utf-8"), str(o.program))
        if problem:
            raise Problem(f"Line {problem['line']}: {problem['text']}")
        moves, new = build(raw, gait, leg, setup["params"]), obey(setup, told)
        if now and (new["world"], new["robot"]) != (now["world"], now["robot"]):
            raise Problem("Close MuJoCo and open it again to change the ground or the robot")
        now.update(new)
        if control:
            control.b = new["balance"]
        return moves

    try:
        moves = load()
    except (Problem, OSError) as e:
        sys.exit(str(e))
    model = mujoco.MjModel.from_xml_string(now["xml"])
    control = Control(now, model)
    if o.check or o.trace:
        sys.exit(run(model, control, moves, o.trace))
    show(model, control, moves, load, [o.program, *([o.gait] if o.gait else [])])


if __name__ == "__main__":
    main()
