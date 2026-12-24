"""Write robot/fixtures/leg_sweep_ik.json: IK of a foot grid from LEG OPTIM/leg_sweep.py (read-only import)."""
import json, math, sys, pathlib
here = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent.parent / "LEG OPTIM"))
import leg_sweep as ls
leg = ls.Leg(0.1398, 0.1800, 0.0902, 0.1000, 0.1200, offset_deg=-154.9)
out = []
for xi in range(-120, 121, 10):
    for yi in range(-310, -149, 10):
        p = leg.ik((xi / 1000, yi / 1000))
        if p: out.append({"x": xi, "y": yi, "qt": p["qt"], "qc": p["qc"]})
(here.parent / "robot/fixtures/leg_sweep_ik.json").write_text(json.dumps(out))
print(len(out), "points")
