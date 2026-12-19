#!/usr/bin/env python3
"""Token HUD helper. Prints one JSON object. Usage: snapshot.py <sessionID>  |  --dashboard  |  --board  |  --level off|lite|full|ultra

Reads, never writes (apart from two small cache files in the temp dir):
  - the Token Optimizer OpenCode engine's SQLite files (quality, context, tool calls, compactions)
  - Claude's Token Optimizer (optional): savings headline and cache lifetime via its measure.py
  - Claude's usage limits (optional): api.anthropic.com/api/oauth/usage with the Claude Code login
    token in ~/.claude/.credentials.json. Set TOKEN_HUD_NO_LIMITS=1 to turn that off.
  - the Ponytail level flag (OpenCode's, else Claude's); --level writes OpenCode's flag, which the Ponytail plugin reads every turn
"""
import glob, json, os, sqlite3, subprocess, sys, tempfile, time, urllib.request

HOME = os.path.expanduser("~")
TMP = tempfile.gettempdir()

def cached(name, ttl, produce):
    path = os.path.join(TMP, "token-hud-" + name + ".json")
    try:
        with open(path) as f:
            c = json.load(f)
        if time.time() - c["at"] < ttl:
            return c["v"]
    except (OSError, ValueError, KeyError):
        c = None
    v = produce()
    if v is None and c and time.time() - c["at"] < 1800:
        return c["v"]  # keep the last good value for 30 minutes when a refresh fails
    try:
        with open(path, "w") as f:
            json.dump({"at": time.time(), "v": v}, f)
    except OSError:
        pass
    return v

def engine_dir():
    for base in (os.environ.get("LOCALAPPDATA"), os.environ.get("XDG_DATA_HOME"),
                 os.path.join(HOME, ".local", "share"), os.path.join(HOME, "Library", "Application Support")):
        if base and os.path.isdir(os.path.join(base, "token-optimizer")):
            return os.path.join(base, "token-optimizer")

def grade(score):  # same bands as the engine's scoreToGrade
    for floor, g in ((90, "S"), (80, "A"), (70, "B"), (55, "C"), (40, "D")):
        if score >= floor:
            return g
    return "F"

def query(path, sql):
    try:
        con = sqlite3.connect("file:%s?mode=ro" % path.replace("\\", "/"), uri=True, timeout=1)
        try:
            return con.execute(sql).fetchall()
        finally:
            con.close()
    except sqlite3.Error:
        return []

LEVELS = ("off", "lite", "full", "ultra")
CONFIG = os.environ.get("XDG_CONFIG_HOME") or os.path.join(HOME, ".config")
# OpenCode's Ponytail plugin keeps its level here; Claude Code's flag is the fallback.
FLAGS = (os.path.join(CONFIG, "opencode", ".ponytail-active"), os.path.join(HOME, ".claude", ".ponytail-active"))

def ponytail():
    for flag in FLAGS:
        try:
            with open(flag) as f:
                level = f.readline().strip().lower()
            if level in LEVELS:
                return level
        except OSError:
            pass
    return "off"

def set_level(level):
    ok = level in LEVELS
    if ok:
        os.makedirs(os.path.dirname(FLAGS[0]), exist_ok=True)
        with open(FLAGS[0], "w") as f:
            f.write(level)
    print(json.dumps({"ok": ok}))

def board():
    page = os.path.join(CONFIG, "ponytail", "band", "board.html")
    ok = os.path.exists(page)
    if ok:
        if os.name == "nt":
            os.startfile(page)
        else:
            subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", page])
    print(json.dumps({"ok": ok}))

def newest(pattern):
    hits = glob.glob(pattern, recursive=True)
    return max(hits, key=os.path.getmtime) if hits else None

def claude_to():
    """(measure.py, snapshot dir) of Claude's Token Optimizer, or None."""
    m = newest(os.path.join(HOME, ".claude", "plugins", "cache", "*", "token-optimizer", "*", "skills", "token-optimizer", "scripts", "measure.py"))
    d = newest(os.path.join(HOME, ".claude", "plugins", "data", "token-optimizer-*", "data"))
    return (m, d) if m and d else None

def claude_status():
    found = claude_to()
    sess = newest(os.path.join(HOME, ".claude", "projects", "*", "*.jsonl"))
    if not found or not sess:
        return None
    env = dict(os.environ, TOKEN_OPTIMIZER_SNAPSHOT_DIR=found[1])
    try:
        out = subprocess.run([sys.executable, found[0], "status-bar", "--session", os.path.basename(sess)[:-6], "--json"],
                             env=env, capture_output=True, text=True, timeout=8).stdout
        j = json.loads(out)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    sv = j.get("savings") or {}
    disp = ((sv.get("savings_headline") or {}).get("display") or {})
    return {"savingsText": disp.get("short") or None, "savingsTokens": sv.get("total_30d_tokens"),
            "cacheLifetime": {"1h": 3600, "5m": 300}.get(j.get("cache_lifetime"))}

def claude_limits():
    if os.environ.get("TOKEN_HUD_NO_LIMITS"):
        return None
    try:
        with open(os.path.join(HOME, ".claude", ".credentials.json")) as f:
            token = json.load(f)["claudeAiOauth"]["accessToken"]
        req = urllib.request.Request("https://api.anthropic.com/api/oauth/usage", headers={
            "Authorization": "Bearer " + token, "anthropic-beta": "oauth-2025-04-20", "User-Agent": "token-hud"})
        j = json.load(urllib.request.urlopen(req, timeout=8))
    except (OSError, ValueError, KeyError, TypeError):
        return None
    pick = lambda k: {"pct": j[k]["utilization"], "resetsAt": j[k].get("resets_at")} if j.get(k) and j[k].get("utilization") is not None else None
    return {"fiveHour": pick("five_hour"), "week": pick("seven_day")}

def dashboard():
    found = claude_to()
    if found:
        subprocess.Popen([sys.executable, found[0], "dashboard", "--user"], env=dict(os.environ, TOKEN_OPTIMIZER_SNAPSHOT_DIR=found[1]),
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(json.dumps({"ok": bool(found)}))

def main(sid):
    out = {"ponytail": ponytail(), "engine": False, "quality": None, "grade": None, "fill": None,
           "compactions": None, "toolCalls": None, "savedTokens": None, "savingsText": None,
           "cacheLifetime": None, "limits": None, "dashboard": claude_to() is not None}
    base = engine_dir()
    if base:
        dbs = glob.glob(os.path.join(base, "sessions", "*", glob.escape(sid) + ".db"))
        if dbs:
            row = query(max(dbs, key=os.path.getmtime),
                        "select resource_health, fill_pct, compactions, tool_calls from quality_cache where id=1")
            if row and row[0][0] is not None:
                q, fill, comp, calls = row[0]
                out.update(engine=True, quality=q, grade=grade(q), compactions=comp, toolCalls=calls,
                           fill=None if fill is None else (fill * 100 if fill <= 1 else fill))
        row = query(os.path.join(base, "trends.db"), "select coalesce(sum(tokens_saved),0) from savings_events")
        if row:
            out["savedTokens"] = row[0][0]
    cs = cached("status", 60, claude_status)
    if cs:
        out.update(savingsText=cs["savingsText"], cacheLifetime=cs["cacheLifetime"])
        if cs.get("savingsTokens"):
            out["savedTokens"] = cs["savingsTokens"]
    out["limits"] = cached("limits", 120, claude_limits)
    print(json.dumps(out))

if __name__ == "__main__":
    if sys.argv[-1] == "--dashboard":
        dashboard()
    elif sys.argv[-1] == "--board":
        board()
    elif sys.argv[-2] == "--level":
        set_level(sys.argv[-1])
    else:
        main(sys.argv[-1])
