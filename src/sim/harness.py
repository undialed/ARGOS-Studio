# Runs programs for the app, with whatever argos.py the editor holds. burn() is always the app's own.
import json
import sys
import traceback
import types

_seen = {}


def _module(name, source):
    m = types.ModuleType(name)
    m.__file__ = name + ".py"
    exec(compile(source, m.__file__, "exec"), m.__dict__)
    return m


def _problem(e, file):
    if isinstance(e, SyntaxError) and e.filename == file:
        return {"file": file, "line": e.lineno or 1, "text": f"{e.msg[:1].upper()}{e.msg[1:]}"}
    lines = [f.lineno for f in traceback.extract_tb(e.__traceback__) if f.filename == file]
    return {"file": file, "line": lines[-1] if lines else 0, "text": f"{type(e).__name__}: {e}"}


def _check(source, file):
    """Only the grammar: desktop MuJoCo runs it."""
    if _seen.get(file, (None,))[0] != source:
        try:
            compile(source, file, "exec")
            _seen[file] = source, None
        except (SyntaxError, ValueError) as e:
            _seen[file] = source, _problem(e, file)
    return _seen[file][1]


def _run(source, argos):
    try:
        if _seen.get("argos") != argos or "argos" not in sys.modules:
            sys.modules.pop("argos", None)
            sys.modules["argos"] = _module("argos", argos)
            _seen["argos"] = argos
        out = json.loads(sys.modules["argos"].run_json(source))
        json.dumps(out, allow_nan=False)
        return out
    except BaseException as e:
        return {"moves": [], "problem": _problem(e, "argos.py"), "settings": {}, "printed": ""}


def answer(message):
    q = json.loads(message)
    if "original" in q:
        _seen["own"] = _module("argos_own", q["original"])
        return ""
    source, skipped = q["source"], []
    if "changes" in q:
        source, skipped = _seen["own"].burn(source, q["changes"])
    out = _run(source, q["argos"])
    return json.dumps({**out, "text": source, "skipped": skipped, "mujoco": _check(q["player"], "argos_mujoco.py")})


answer
