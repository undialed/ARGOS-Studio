// ---------- vertical foot motion ----------
// Defaults; 'V <lift mm> <seconds per cycle> <cycles>' overrides, within these bounds.
const float LIFT_DEFAULT = 0.040f, PERIOD_DEFAULT = 4.0f;
const int CYCLES_DEFAULT = 3;
const float LIFT_MAX = 0.100f;  // m  (path checked OK to 100 mm above the stand pose)
const float PERIOD_MIN = 0.25f; // s  (was 0.5; 80 mm at 0.5 s: hip ~3.6 turns/s, foot ~0.6 g. 100 mm at
                                // 0.25 s: ~9 turns/s, ~3.2 g)
const int CYCLES_MAX = 10;
float LIFT = LIFT_DEFAULT, PERIOD = PERIOD_DEFAULT;
int CYCLES = CYCLES_DEFAULT;
float PAUSE_BOT = 0, PAUSE_TOP = 0; // s held at the bottom between strokes / at the top (W only)
const float PAUSE_MAX = 10.0f;
const int MOVES_MAX = 20;
int NMOVES = 0;          // Q only: number of single up/down moves (0 = V/W cycle mode)
float MPAUSE[MOVES_MAX]; // Q only: pause after move i (none after the last)

// Q: each move is a half stroke of PERIOD/2, up on even moves, down on odd, then MPAUSE[i].
float seqTotal() {
  float T = NMOVES * PERIOD * 0.5f;
  for (int i = 0; i < NMOVES - 1; i++)
    T += MPAUSE[i];
  return T;
}
float seqFrac(float t) {
  const float half = PERIOD * 0.5f;
  for (int i = 0; i < NMOVES; i++) {
    bool up = (i % 2 == 0);
    if (t < half)
      return up ? 0.5f * (1 - cosf(PI * t / half)) : 0.5f * (1 + cosf(PI * t / half));
    t -= half;
    float p = (i < NMOVES - 1) ? MPAUSE[i] : 0;
    if (t < p)
      return up ? 1 : 0;
    t -= p;
  }
  return 0;
}

// Lift fraction 0..1 at time t: up in PERIOD/2 (half cosine), hold PAUSE_TOP, down in PERIOD/2,
// hold PAUSE_BOT, repeat. Speed is zero at both ends of each half stroke, so pauses join smoothly.
float liftFrac(float t) {
  if (NMOVES > 0)
    return seqFrac(t);
  const float Tc = PERIOD + PAUSE_TOP + PAUSE_BOT, half = PERIOD * 0.5f;
  float tc = fmodf(t, Tc);
  if (tc < half)
    return 0.5f * (1 - cosf(PI * tc / half));
  tc -= half;
  if (tc < PAUSE_TOP)
    return 1;
  tc -= PAUSE_TOP;
  if (tc < half)
    return 0.5f * (1 + cosf(PI * tc / half));
  return 0;
}
// ---------- walking step cycle (G) ----------
bool GAIT = false; // vertical() runs the step cycle instead of vertical strokes
float G_LEN = 0.040f, G_HEIGHT = 0.030f, G_T = 2.0f, G_DUTY = 0.60f;
int G_STEPS = 3;
const float G_LEN_MAX = 0.120f, G_HEIGHT_MAX = 0.060f, G_T_MIN = 0.4f, G_T_MAX = 5.0f;
const int G_STEPS_MAX = 10;

float smooth01(float x) {
  x = constrain(x, 0.0f, 1.0f);
  return x * x * (3 - 2 * x);
}

// Step shape at phase ph (0..1): u = fore/aft -1 (front) .. +1 (rear), w = lift 0..1.
// Stance: straight line front -> rear at constant speed. Swing: Hermite curve rear -> front that leaves
// and lands at the stance speed (no jerk at lift-off / touch-down), lift = sin^2 bump.
void stepShape(float ph, float b, float &u, float &w) {
  if (ph < b) {
    u = -1 + 2 * ph / b;
    w = 0;
    return;
  }
  float s = (ph - b) / (1 - b), m = (2 / b) * (1 - b);
  float s2 = s * s, s3 = s2 * s;
  u = (2 * s3 - 3 * s2 + 1) + (s3 - 2 * s2 + s) * m - (-2 * s3 + 3 * s2) + (s3 - s2) * m;
  w = 0.5f * (1 - cosf(2 * PI * s));
}

// Foot position (model frame, m) at time t of a G run: centred on the stand pose, starting at
// mid-stance; the step size ramps 0 -> full over the first step and back to 0 over the last.
V2 gaitFoot(float t) {
  const float total = (G_STEPS + 2) * G_T;
  float a = smooth01(t / G_T) * (1 - smooth01((t - (total - G_T)) / G_T));
  float ph = fmodf(t / G_T + G_DUTY * 0.5f, 1.0f), u, w;
  stepShape(ph, G_DUTY, u, w);
  return v(STAND_X + a * 0.5f * G_LEN * u, STAND_Y + a * G_HEIGHT * w);
}

// Keep the bench strokes, but preflight them in slices. C uses the same two
// path buffers and transition as imported loops, with the bench step shape.
struct Strokes {
  uint32_t pending = 0;
  int index = 0, count = 0;
  float total = 0, dt = 0;
  Peak peak;
  bool continuous = false;
  V2 at(float t) {
    if (continuous) {
      float u, w;
      stepShape(fmodf(t / G_T + G_DUTY * .5f, 1.f), G_DUTY, u, w);
      return v(500 * G_LEN * u, 1000 * G_HEIGHT * w);
    }
    if (GAIT)
      return vmul(vsub(gaitFoot(t), v(STAND_X, STAND_Y)), 1000);
    return v(0, 1000 * LIFT * (t >= total ? 0 : liftFrac(t)));
  }
  const char *configure(const Args &a) {
    float f[24] = {};
    for (int i = 0; i < a.n; i++)
      if (!a.real(i, f[i]))
        return "expected decimal values";
    uint32_t repeats = 0;
    continuous = !strcmp(a.verb, "C");
    GAIT = !strcmp(a.verb, "G") || continuous;
    NMOVES = 0;
    PAUSE_TOP = PAUSE_BOT = 0;
    if (GAIT) {
      if (a.n && (a.n < (continuous ? 3 : 4) || a.n > (continuous ? 4 : 5)))
        return "use C length height seconds [stancePct] or G length height seconds steps [stancePct]";
      G_LEN = a.n ? f[0] / 1000 : (continuous ? .060f : .040f);
      G_HEIGHT = a.n ? f[1] / 1000 : (continuous ? .040f : .030f);
      G_T = a.n ? f[2] : (continuous ? 1.f : 2.f);
      G_DUTY = a.n == (continuous ? 4 : 5) ? f[a.n - 1] / 100 : .6f;
      if (!continuous && a.n && (!a.number(3, repeats) || !repeats || repeats > G_STEPS_MAX))
        return "need 1..10 steps";
      G_STEPS = a.n ? int(repeats) : 3;
      if (G_LEN < 0 || G_LEN > G_LEN_MAX || G_HEIGHT < 0 || G_HEIGHT > G_HEIGHT_MAX || G_T < G_T_MIN ||
          G_T > G_T_MAX || G_DUTY < .4f || G_DUTY > .8f)
        return "need length 0..120, height 0..60, seconds 0.4..5, stance 40..80";
      total = continuous ? G_T : (G_STEPS + 2) * G_T;
    } else {
      bool seq = !strcmp(a.verb, "Q"), timed = !strcmp(a.verb, "V");
      if ((seq || a.n) && (a.n < 3 || !a.number(2, repeats) || !repeats || repeats > MOVES_MAX ||
                           f[0] <= 0 || f[1] <= 0))
        return "need positive lift, period or speed, and count";
      LIFT = a.n ? f[0] / 1000 : LIFT_DEFAULT;
      PERIOD = a.n ? (timed ? f[1] : 2 * LIFT * 1000 / f[1]) : PERIOD_DEFAULT;
      if (LIFT > LIFT_MAX || PERIOD < PERIOD_MIN)
        return "lift up to 100 mm, period at least 0.25 s";
      for (int i = 3; i < a.n; i++)
        if (f[i] < 0 || f[i] > PAUSE_MAX)
          return "pauses must be 0..10 seconds";
      if (seq) {
        NMOVES = int(repeats);
        if (NMOVES % 2 || a.n != NMOVES + 2)
          return "need an even move count and one pause between moves";
        for (int i = 0; i < NMOVES - 1; i++)
          MPAUSE[i] = f[i + 3];
        total = seqTotal();
      } else {
        CYCLES = a.n ? int(repeats) : CYCLES_DEFAULT;
        if (CYCLES > CYCLES_MAX || a.n > (timed ? 3 : 5))
          return "up to 10 cycles, optional bottom and top pauses for W";
        PAUSE_BOT = f[3];
        PAUSE_TOP = f[4];
        total = (PERIOD + PAUSE_BOT + PAUSE_TOP) * CYCLES - PAUSE_BOT;
      }
    }
    if (!finiteFloat(total) || total > 3600)
      return "stroke must finish within an hour";
    count = int(ceilf(total / .002f));
    if (count > 100000)
      count = 100000;
    dt = total / count;
    if (continuous) {
      if (count + 1 > MAX_POINTS)
        return "too many samples";
      upload.stage().n = count + 1;
      upload.stage().ms = int(roundf(1000 * G_T));
    }
    index = 0;
    peak = Peak{};
    pending = a.seq;
    return nullptr;
  }
} strokes;

struct FootStream {
  float phase = 0, otherPhase = 0, elapsed = 0, abortVel = ABORT_VEL;
  uint32_t last = 0, transition = 0, stopAt = 0, settleAt = 0;
  bool blending = false, starting = false, stopping = false, settling = false;
  void begin(bool walking) {
    mode = walking ? Walk : Stroke;
    for (int i = 0; i < 2; i++) {
      for (float &q : historyQ[i])
        q = standQ[i];
      limits(i, V_CURRENT_LIM, V_VEL_LIM);
    }
    elapsed = phase = 0;
    last = micros();
    transition = millis();
    blending = stopping = settling = false;
    starting = walking;
    abortVel = walking ? upload.buffers[upload.active].abortVel : strokes.peak.limit();
  }
  void startOrReplace() {
    upload.ready = false;
    upload.active = 1 - upload.active;
    if (mode != Walk)
      return begin(true);
    otherPhase = phase;
    phase = phase * upload.buffers[upload.active].ms / upload.stage().ms;
    transition = millis();
    blending = true;
    abortVel = fmaxf(abortVel, upload.buffers[upload.active].abortVel);
  }
  void stop() {
    if (stopping || settling)
      return;
    stopping = true;
    stopAt = millis();
    upload.cancel();
    event("stop", "easing to stand");
  }
  void tick() {
    if (!guard(abortVel, true))
      return;
    if (settling) {
      if (millis() - settleAt >= 500)
        atStand();
      return;
    }
    uint32_t now = micros();
    if (now - last < 10000)
      return;
    float dt = (now - last) * .000001f;
    last = now;
    if (dt > .030f)
      return release("missed motion tick");
    elapsed += dt;
    V2 mm;
    bool done = false;
    if (mode == Walk) {
      Path &p = upload.buffers[upload.active];
      phase = fmodf(phase + dt * 1000, p.ms);
      mm = p.at(phase);
      if (blending || starting) {
        V2 previous = {0, 0};
        if (blending) {
          Path &old = upload.stage();
          otherPhase = fmodf(otherPhase + dt * 1000, old.ms);
          previous = old.at(otherPhase);
        }
        float weight = smooth01((millis() - transition) / 2000.f);
        mm = vadd(previous, vmul(vsub(mm, previous), weight));
        if (weight >= 1) {
          starting = blending = false;
          abortVel = p.abortVel;
        }
      }
    } else {
      done = elapsed >= strokes.total;
      mm = done ? v(0, 0) : strokes.at(elapsed);
    }
    if (stopping) {
      float weight = smooth01((millis() - stopAt) / 2000.f);
      mm = vmul(mm, 1 - weight);
      done |= weight >= 1;
    }
    float q[2];
    // Checked before it started. The extra degree keeps rounding from dropping the leg.
    if (const char *why = solve(mm, q, OPENING_MAX + 1))
      return release(why);
    for (int i = 0; i < 2; i++) {
      float ff = (q[i] - historyQ[i][0]) / dt;
      if (!finiteFloat(ff) || fabsf(ff) * 1.4f > .9f * V_VEL_LIM)
        return release("transition too fast");
      position(i, q[i], done ? 0 : ff);
      historyQ[i][2] = historyQ[i][1];
      historyQ[i][1] = historyQ[i][0];
      historyQ[i][0] = q[i];
    }
    if (done) {
      settling = true;
      settleAt = millis();
      for (int i = 0; i < 2; i++)
        limits(i);
    }
  }
} stream;

void cancelPending() {
  upload.cancel();
  if (strokes.pending)
    ack(strokes.pending, "stroke check cancelled");
  strokes.pending = 0;
}
void preflight() {
  if (upload.checking && upload.checker.tick()) {
    upload.ready = !upload.checker.reason;
    ack(upload.checking, upload.checker.reason);
    upload.checking = 0;
  }
  if (!strokes.pending || mode == Stand)
    return;
  if (mode != Standing && mode != Walk)
    return cancelPending();
  for (int k = 0; k < 8; k++) {
    V2 m = strokes.at(strokes.index * strokes.dt);
    if (strokes.continuous)
      upload.stage().mm[strokes.index] = m;
    if (const char *why = strokes.peak.sample(m, strokes.dt)) {
      ack(strokes.pending, why);
      strokes.pending = 0;
      return;
    }
    if (++strokes.index > strokes.count) {
      uint32_t seq = strokes.pending;
      strokes.pending = 0;
      if (strokes.peak.limit() > .9f * V_VEL_LIM)
        return ack(seq, "motor speed too close to 15 turns/s");
      action = seq;
      if (strokes.continuous) {
        Path &p = upload.stage();
        p.mm[p.n - 1] = p.mm[0];
        p.abortVel = strokes.peak.limit();
        stream.startOrReplace();
      } else
        stream.begin(false);
      ack(seq);
      return;
    }
  }
}
