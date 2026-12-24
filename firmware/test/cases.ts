// Exercise the real Studio checker and timing. No fixture values copied from C++.
import { defaultPath, timing } from "../../src/gait/path"
import { checkPath } from "../../src/gait/check"
for (const kind of ["ok", "slow", "reach", "limits", "straight", "speed"]) {
  const p = defaultPath()
  if (kind === "slow") p.stepTime = 5
  if (kind === "reach" || kind === "limits")
    p.anchors.forEach(a => a.y += kind === "reach" ? -80 : 150)
  if (kind === "straight") p.anchors.forEach(a => a.y -= 32)
  if (kind === "speed") {
    p.stepTime = .4
    p.stance = .8
    p.anchors[0].x += 26
    p.anchors[2].x -= 26
    p.anchors[1].y += 18
  }
  const r = checkPath(p), tm = timing(p), n = Math.round(p.stepTime * 500)
  const status = r.ok ? "ok" : r.reason!.includes("reach") ? "reach" : r.reason!.includes("limits") ? "limits" : r.reason!.includes("straight") ? "straight" : "speed"
  if (status !== (kind === "slow" ? "ok" : kind)) throw Error(kind)
  console.log(status, n + 1, n * 2, r.peakHip, r.peakKnee)
  for (let i = 0; i <= n; i++) {
    const {x,y} = tm.at(i === n ? 0 : i * .002).p
    console.log((x + 16.8).toFixed(6), (y + 259.5).toFixed(6))
  }
}
