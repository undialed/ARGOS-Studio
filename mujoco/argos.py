"""Moves for ARGOS programs. The same file runs inside ARGOS Studio and in desktop MuJoCo.

    from argos import *

    stand(1)
    for speed in (0.8, 0.7, 0.6):
        walk(3, step=speed, stance=0.75)

balance(), ground() and robot() set the numbers beside Sim. They go before the first move.
Every move starts with its seconds. Distances are mm, turns are degrees a second to the left.
The program runs first and lists its moves, then the robot plays them, so it can't read the robot
while it moves. Simulation only: nothing here talks to a motor.
"""
import ast
import contextlib
import io
import json
import math
import sys
import tokenize
import traceback

# What a program can use. Add the name of your own function here too.
__all__ = ["stand", "walk", "trot", "gait", "body", "thrust", "feet", "follow", "balance", "ground", "robot", "math"]

LEGS = ("FL", "FR", "RL", "RR")
MOST = 2000  # moves in one program
TICK = 0.01  # s between the points follow() asks for
SAMPLES = 60000
LIMITS = {
    "step": (0.4, 5), "stance": (0.4, 0.8), "length": (-120, 120), "lift": (5, 60), "turn": (-20, 20),
    "height": (-120, 30), "forward": (-60, 60), "left": (-60, 60), "up": (5, 150),
}
# Setting: (low, high). None is True or False.
SETTINGS = {
    "balance": {"on": None, "support": (0, 1.2), "level": (0, 1.5), "damping": (0, 0.3), "step": (0, 0.3), "height": (-40, 25)},
    "ground": {"grip": (0.05, 1.2), "slope": (-15, 15)},
    "robot": {"mass": (5, 20), "length": (250, 500), "width": (160, 400), "torque": (4, 20)},
}
PROGRAM = "<program>"
_moves, _settings, _asked = [], {}, 0


def _number(name, x, lo=None, hi=None):
    if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x):
        raise ValueError(f"{name} needs a number, not {x!r}")
    if lo is not None and not lo <= x <= hi:
        raise ValueError(f"{name} goes from {lo} to {hi}, not {x:g}")
    return float(x)


def _limit(name, x):
    return _number(name, x, *LIMITS[name])


def _line():
    """The program's line being run."""
    f = sys._getframe()
    while f:
        if f.f_code.co_filename == PROGRAM:
            return f.f_lineno
        f = f.f_back
    return 0


def _set(group, values):
    if _moves:
        raise ValueError(f"{group} goes before the first move")
    for name, x in values.items():
        if x is None:
            continue
        limit = SETTINGS[group][name]
        if limit is None and not isinstance(x, bool):
            raise ValueError(f"{name} is True or False, not {x!r}")
        _settings.setdefault(group, {})[name] = [x if limit is None else _number(name, x, *limit), _line()]


def _add(name, seconds, **more):
    _number("seconds", seconds, 0.05, 600)
    if len(_moves) >= MOST:
        raise ValueError(f"More than {MOST} moves. Does a loop never end?")
    _moves.append({"line": _line(), "name": name, "time": float(seconds), **more})


def _where(height=0, forward=0, left=0):
    """Feet from the body, app frame in metres: x to the rear, y up, z to the left."""
    return [_limit("forward", forward) / 1000, -_limit("height", height) / 1000, -_limit("left", left) / 1000]


def _leg(name):
    if not isinstance(name, str) or name.upper() not in LEGS:
        raise ValueError(f"{name!r} is not a leg. Use FL, FR, RL or RR")
    return LEGS.index(name.upper())


def _foot(name, at):
    if not isinstance(at, (tuple, list)) or len(at) not in (2, 3):
        raise ValueError(f"{name} needs mm forward and up, like {name}=(0, 40)")
    forward, up, left = (*(_number(name, x, -150, 150) for x in at), 0.0)[:3]
    if up < 0:
        raise ValueError(f"{name} can't go below the ground. Use 0 or more for up")
    return [-forward / 1000, up / 1000, left / 1000]


def _feet(legs):
    out = [[0.0, 0.0, 0.0] for _ in LEGS]
    for name, at in legs.items():
        i = _leg(name)
        out[i] = _foot(name, at)
    return out


def _gait(name, seconds, order, step, stance, length, lift, turn):
    shape = {k: _limit(k, v) for k, v in dict(step=step, stance=stance, length=length, lift=lift).items() if v is not None}
    _add(name, seconds, shape=shape, turn=math.radians(_limit("turn", turn)), order=order)


def stand(seconds=1):
    """Go back to the stand pose."""
    _add("stand", seconds)


def walk(seconds, *, step=None, stance=None, length=None, lift=None, turn=0):
    """One foot at a time, on the path drawn in Motion.
    step: seconds per step. stance: share of a step on the ground. length, lift: mm. A minus length goes backward."""
    _gait("walk", seconds, [0.75, 0.25, 0.0, 0.5], step, stance, length, lift, turn)


def trot(seconds, *, step=None, stance=None, length=None, lift=None, turn=0):
    """Two feet at a time, corner to corner. Takes the same settings as walk."""
    _gait("trot", seconds, [0.0, 0.5, 0.5, 0.0], step, stance, length, lift, turn)


def gait(seconds, *, FL, FR, RL, RR, step=None, stance=None, length=None, lift=None, turn=0):
    """Your own leg order: how far ahead each leg is, as a share of a step from 0 to 1."""
    order = [_number(n, x, 0, 1) % 1 for n, x in zip(LEGS, (FL, FR, RL, RR))]
    _gait("gait", seconds, order, step, stance, length, lift, turn)


def body(seconds, *, height=0, forward=0, left=0):
    """Move the body over its feet, mm from the stand pose."""
    _add("body", seconds, body=_where(height, forward, left))


def thrust(seconds, *, up, forward=0):
    """Push off with all four legs. up: how far they push, mm, from where the body is now. Shorter is harder."""
    _add("thrust", seconds, by=[_limit("forward", forward) / 1000, -_limit("up", up) / 1000, 0.0])


def feet(seconds, **legs):
    """Move feet: mm forward, up and, if you need it, left. feet(0.5, FL=(0, 40)). Feet you leave out go back down."""
    _add("feet", seconds, feet=_feet(legs))


def follow(seconds, where):
    """Your own motion. where(t) gets the seconds since it began and returns any of
    height, forward, left, FL, FR, RL, RR: {"height": -20, "FL": (0, 40)}."""
    global _asked
    _number("seconds", seconds, 0.05, 600)
    if not callable(where):
        raise ValueError("follow needs a function: def where(t): return {...}")
    n = max(1, round(seconds / TICK))
    _asked += n
    if _asked > SAMPLES:
        raise ValueError(f"More than {SAMPLES * TICK:.0f} seconds of follow in one program")
    track = []
    for i in range(n + 1):
        at = where(min(i * TICK, seconds))
        if not isinstance(at, dict):
            raise ValueError(f'The function for follow must return {{"height": 0}} or the like, not {at!r}')
        b = {k: v for k, v in at.items() if k in ("height", "forward", "left")}
        track.append([_where(**b), *_feet({k: v for k, v in at.items() if k not in b})])
    _add("follow", seconds, track=track)


def balance(*, on=None, support=None, level=None, damping=None, step=None, height=None):
    """The balance controller. support: share of the weight, 1 is all of it. height: mm from the stand pose."""
    _set("balance", locals())


def ground(*, grip=None, slope=None):
    """grip: 0.1 is ice, 0.8 is rubber on concrete. slope: degrees, plus is uphill."""
    _set("ground", locals())


def robot(*, mass=None, length=None, width=None, torque=None):
    """mass: kg. length, width: mm between hips. torque: the motor limit in Nm."""
    _set("robot", locals())


def run(source, name="your program"):
    """Run a program and return (moves, problem, settings). A problem is {"line", "text"}, or None."""
    global _asked
    _moves.clear()
    _settings.clear()
    _asked = 0
    try:
        code = compile(source, PROGRAM, "exec")
        exec(code, {"__name__": "__main__", "__file__": name, **{k: globals()[k] for k in __all__}})
    except SyntaxError as e:
        return [], {"line": e.lineno or 1, "text": f"{e.msg[:1].upper()}{e.msg[1:]}"}, {}
    except SystemExit:
        pass
    except BaseException as e:
        if isinstance(e, KeyboardInterrupt):
            raise
        lines = [f.lineno for f in traceback.extract_tb(e.__traceback__) if f.filename == PROGRAM]
        text = str(e) if isinstance(e, ValueError) and str(e) else f"{type(e).__name__}: {e}"
        for own in __all__:
            text = text.replace(f"TypeError: {own}()", f"{own}()")
        last = traceback.extract_tb(e.__traceback__)[-1]
        if last.filename.endswith("argos.py") and not isinstance(e, ValueError):
            text += f" (argos.py line {last.lineno})"
        return [], {"line": lines[-1] if lines else 1, "text": text}, {}
    if not _moves:
        return [], {"line": 1, "text": "Nothing to play yet. Try walk(4)"}, {}
    return list(_moves), None, {k: dict(v) for k, v in _settings.items()}


def run_json(source):
    """For the app: the moves, the problem, and the end of what the program printed."""
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        moves, problem, settings = run(source)
    return json.dumps({"moves": moves, "problem": problem, "settings": settings, "printed": out.getvalue()[-2000:]})


# ---- writing numbers into a program ----
def _value(x):
    return repr(x) if isinstance(x, bool) else f"{x:.4f}".rstrip("0").rstrip(".")


def _plain(node):
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        node = node.operand
    return isinstance(node, ast.Constant) and isinstance(node.value, (int, float))


def burn(source, changes):
    """Write settings into the calls that own them: [{"name", "line" or None for a new call, "set"}].
    Only plain numbers are replaced. Returns (source, skipped), skipped as {"line", "text"}."""
    lines, tree = source.split("\n"), ast.parse(source)
    starts = [0]
    for text in lines:
        starts.append(starts[-1] + len(text) + 1)
    at = lambda line, byte: starts[line - 1] + len(lines[line - 1].encode()[:byte].decode())  # ast counts bytes
    tokens = [t for t in tokenize.generate_tokens(io.StringIO(source).readline) if t.type not in (tokenize.COMMENT, tokenize.NL)]
    calls, edits, skipped, added, new = [n for n in ast.walk(tree) if isinstance(n, ast.Call)], [], [], {}, {}
    for c in changes:
        name, line = c["name"], c["line"]
        if line is None:
            new.setdefault(name, {}).update(c["set"])
            continue
        own = [n for n in calls if n.lineno == line and (getattr(n.func, "id", None) == name or getattr(n.func, "attr", None) == name)]
        for key, x in c["set"].items():
            if len(own) != 1 or any(k.arg is None for k in own[0].keywords):
                skipped.append({"line": line, "text": f"Can't tell where {key} goes on line {line}. Change it there"})
                continue
            had = next((k.value for k in own[0].keywords if k.arg == key), None)
            if had is None:
                added.setdefault(id(own[0]), (own[0], {}))[1][key] = x
            elif _plain(had):
                edits.append((at(had.lineno, had.col_offset), at(had.end_lineno, had.end_col_offset), _value(x)))
            else:
                skipped.append({"line": line, "text": f"Line {line} works out {key} itself. Change it there"})
    write = lambda values: ", ".join(f"{k}={_value(x)}" for k, x in values.items())
    for node, values in added.values():
        close = at(node.end_lineno, node.end_col_offset) - 1
        last = [t for t in tokens if starts[t.end[0] - 1] + t.end[1] <= close][-1]
        spot = starts[last.end[0] - 1] + last.end[1]
        edits.append((spot, spot, {"(": "", ",": " "}.get(last.string, ", ") + write(values)))
    for start, end, text in sorted(edits, reverse=True):
        source = source[:start] + text + source[end:]
    if new:
        # Under the imports at the top, above every move.
        head = 0
        for i, node in enumerate(tree.body):
            words = i == 0 and isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str)
            if not words and not isinstance(node, (ast.Import, ast.ImportFrom)):
                break
            if len(tree.body) > i + 1 and tree.body[i + 1].lineno == node.end_lineno:
                break  # shares its line with the next statement
            head = node.end_lineno
        block, lines = [f"{name}({write(values)})" for name, values in new.items()], source.split("\n")
        source = "\n".join([*lines[:head], *([""] if head else []), *block, *([""] if lines[head:head + 1] != [""] else []), *lines[head:]])
    return source, skipped


def burn_json(source, changes):
    text, skipped = burn(source, json.loads(changes))
    return json.dumps({"text": text, "skipped": skipped, "result": json.loads(run_json(text))})
