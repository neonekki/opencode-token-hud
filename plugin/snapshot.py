#!/usr/bin/env python3
"""Prints one JSON object for the Token HUD: reads the Token Optimizer OpenCode
engine's SQLite files (read-only) and the Ponytail flag file. Usage: snapshot.py <sessionID>"""
import glob, json, os, sqlite3, sys

def data_dir():
    home = os.path.expanduser("~")
    for base in (os.environ.get("LOCALAPPDATA"), os.environ.get("XDG_DATA_HOME"),
                 os.path.join(home, ".local", "share"), os.path.join(home, "Library", "Application Support")):
        if base and os.path.isdir(os.path.join(base, "token-optimizer")):
            return os.path.join(base, "token-optimizer")
    return None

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

def ponytail():
    try:
        with open(os.path.join(os.path.expanduser("~"), ".claude", ".ponytail-active")) as f:
            return f.readline().strip().lower() or "full"
    except OSError:
        return "off"

def main(sid):
    out = {"ponytail": ponytail(), "engine": False, "quality": None, "grade": None, "fill": None,
           "compactions": None, "toolCalls": None, "savedTokens": None}
    base = data_dir()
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
    print(json.dumps(out))

if __name__ == "__main__":
    main(sys.argv[-1])
