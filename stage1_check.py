"""Stage 1: Pull 48h ActivityWatch data, merge AFK, classify, and verify validity."""
from datetime import datetime, timedelta, timezone
import heapq, random, re, sys, requests

AW_URL = "http://127.0.0.1:5600"
IST = timezone(timedelta(hours=5, minutes=30), "Asia/Calcutta")
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
TS_RE = re.compile(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$")

# Lock real definitions BEFORE inspecting live ActivityWatch data, then set True.
DEFINITIONS_LOCKED = False
DAILY_TARGET_HOURS = None  # Float > 0 (e.g., 4.0).
BUCKETS = {"window": None, "afk": None}
CONFIG = {
    "deep_apps": ["code.exe", "windowsterminal.exe", "pycharm64.exe", "obsidian.exe", "zotero.exe"],
    "deep_titles": ["github", "arxiv", "stackoverflow", "documentation"],
    "distractions": ["youtube", "instagram", "reddit", "netflix", "twitter", " / x"],
    "browsers": ["chrome.exe", "msedge.exe", "firefox.exe", "brave.exe"],
}

def parse_ts(text):
    """Parse RFC 3339 timestamp with explicit timezone offset into IST."""
    m = TS_RE.match(text.strip()) if isinstance(text, str) else None
    if not m:
        raise ValueError(f"Expected RFC3339 timestamp with offset, got: {text!r}")
    base, frac, tz = m.groups()
    frac_part = f".{(frac + '000000')[:6]}" if frac else ""
    return datetime.fromisoformat(f"{base}{frac_part}{'+00:00' if tz == 'Z' else tz}").astimezone(IST)

def parse_events(raw, w_start, w_end, kind):
    """Validate schema, drop zero-duration events, and clip to [w_start, w_end]."""
    if not isinstance(raw, list):
        raise ValueError(f"Expected list for {kind} events, got {type(raw).__name__}")
    out, zero_skipped = [], 0
    for idx, ev in enumerate(raw):
        if not isinstance(ev, dict) or not {"timestamp", "duration", "data"} <= ev.keys():
            raise ValueError(f"Malformed {kind} event {idx}: {ev!r}")
        dur, data = ev["duration"], ev["data"]
        if isinstance(dur, bool) or not isinstance(dur, (int, float)) or dur < 0 or not isinstance(data, dict):
            raise ValueError(f"Invalid duration/data in {kind} event {idx}: {ev!r}")
        if kind == "window" and not (isinstance(data.get("app"), str) and isinstance(data.get("title"), str)):
            raise ValueError(f"Window event {idx} missing string app/title: {ev!r}")
        if kind == "afk" and data.get("status") not in ("afk", "not-afk"):
            raise ValueError(f"Unexpected AFK status in {idx}: {data!r}")
        if dur == 0:
            zero_skipped += 1
            continue
        start = parse_ts(ev["timestamp"])
        cs, ce = max(start, w_start), min(start + timedelta(seconds=dur), w_end)
        if cs < ce:
            out.append((cs, ce, idx, data))
    return out, zero_skipped

def append_block(out, s, e, app, title):
    if out and out[-1][1] == s and out[-1][2] == app and out[-1][3] == title:
        out[-1] = (out[-1][0], e, app, title)
    else:
        out.append((s, e, app, title))

def merge_intervals(intervals):
    """Union overlapping (start, end) intervals into disjoint sorted spans."""
    merged = []
    for s, e in sorted(intervals):
        if merged and s <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))
        else:
            merged.append((s, e))
    return merged

def resolve_overlaps(win_items):
    """Deduplicate overlapping window events (latest start wins)."""
    if not win_items:
        return [], 0.0
    raw_sec = sum((e - s).total_seconds() for s, e, _, _ in win_items)
    by_start, points = {}, set()
    for s, e, idx, d in win_items:
        by_start.setdefault(s, []).append((-((s - EPOCH) // timedelta(microseconds=1)), -idx, e, d["app"], d["title"]))
        points.update((s, e))
    pts, heap, out = sorted(points), [], []
    for t0, t1 in zip(pts, pts[1:]):
        for item in by_start.get(t0, ()):
            heapq.heappush(heap, item)
        while heap and heap[0][2] <= t0:
            heapq.heappop(heap)
        if heap:
            append_block(out, t0, t1, heap[0][3], heap[0][4])
    return out, max(0.0, raw_sec - sum((e - s).total_seconds() for s, e, _, _ in out))

def intersect_with_afk(blocks, not_afk):
    out, i, j = [], 0, 0
    while i < len(blocks) and j < len(not_afk):
        bs, be, app, title = blocks[i]
        as_, ae = not_afk[j]
        if max(bs, as_) < min(be, ae):
            append_block(out, max(bs, as_), min(be, ae), app, title)
        i, j = (i + 1, j) if be <= ae else (i, j + 1)
    return out

def classify(app, title, cfg):
    a, t = app.lower(), title.lower()
    is_browser = any(b in a for b in cfg["browsers"])
    if any(k in a for k in cfg["distractions"]) or (is_browser and any(k in t for k in cfg["distractions"])):
        return "distraction"
    if any(k in a for k in cfg["deep_apps"]) or (is_browser and any(k in t for k in cfg["deep_titles"])):
        return "deep_work"
    return "distraction" if (not is_browser and any(k in t for k in cfg["distractions"])) else "neutral"

def analyze_events(raw_win, raw_afk, w_start, w_end, cfg):
    """Merge AFK and window events, resolve overlaps, and aggregate Stage 1 metrics."""
    win_items, win_zero = parse_events(raw_win, w_start, w_end, "window")
    afk_items, afk_zero = parse_events(raw_afk, w_start, w_end, "afk")
    not_afk = merge_intervals([(s, e) for s, e, _, d in afk_items if d["status"] == "not-afk"])
    disjoint_win, overlap_sec = resolve_overlaps(win_items)
    totals, by_key, tagged = {"deep_work": 0.0, "distraction": 0.0, "neutral": 0.0}, {}, []
    for s, e, app, title in intersect_with_afk(disjoint_win, not_afk):
        sec, cat = (e - s).total_seconds(), classify(app, title, cfg)
        totals[cat] += sec
        by_key[(app, title, cat)] = by_key.get((app, title, cat), 0.0) + sec
        tagged.append((s, e, app, title, cat))
    return {
        "blocks": tagged, "totals": totals, "top15": sorted(by_key.items(), key=lambda x: -x[1])[:15],
        "not_afk_h": sum((e - s).total_seconds() for s, e in not_afk) / 3600,
        "tracked_h": sum(totals.values()) / 3600, "wall_h": (w_end - w_start).total_seconds() / 3600,
        "overlap_min": overlap_sec / 60, "zero_events": (win_zero, afk_zero),
    }

def get_json(path, params=None):
    r = requests.get(f"{AW_URL}{path}", params=params, timeout=15)
    r.raise_for_status()
    return r.json()

def pick_bucket(buckets, override, typ, pfx):
    if override:
        if override not in buckets:
            raise RuntimeError(f"Bucket {override!r} missing. Available: {list(buckets)}")
        return override
    m = [bid for bid, b in buckets.items() if b.get("type") == typ or bid.startswith(pfx)]
    if len(m) != 1:
        raise RuntimeError(f"Expected 1 {pfx}* bucket, found {m}. All: {[(k, v.get('type')) for k, v in buckets.items()]}")
    return m[0]

def main():
    if not DEFINITIONS_LOCKED or not isinstance(DAILY_TARGET_HOURS, (int, float)) or DAILY_TARGET_HOURS <= 0:
        sys.exit("FAIL: Set CONFIG and DAILY_TARGET_HOURS (> 0), then set DEFINITIONS_LOCKED = True before viewing data.")
    bad = [k for k in CONFIG["deep_titles"] + CONFIG["distractions"] if "." in k and not k.endswith(".exe")]
    if bad:
        print(f"WARN: Domain-like tokens {bad} often miss browser window titles lacking URLs.")
    buckets = get_json("/api/0/buckets/")
    win_id = pick_bucket(buckets, BUCKETS["window"], "currentwindow", "aw-watcher-window_")
    afk_id = pick_bucket(buckets, BUCKETS["afk"], "afkstatus", "aw-watcher-afk_")
    w_end = datetime.now(IST)
    w_start = w_end - timedelta(hours=48)
    q = {"start": (w_start - timedelta(hours=24)).isoformat(), "end": w_end.isoformat(), "limit": -1}
    res = analyze_events(get_json(f"/api/0/buckets/{win_id}/events", q), get_json(f"/api/0/buckets/{afk_id}/events", q), w_start, w_end, CONFIG)
    print(f"Window: {w_start:%Y-%m-%d %H:%M} -> {w_end:%Y-%m-%d %H:%M} IST | Buckets: {win_id}, {afk_id}")
    print(f"Coverage: tracked={res['tracked_h']:.2f}h | not-afk={res['not_afk_h']:.2f}h | wall={res['wall_h']:.2f}h | wall_gap={res['wall_h']-res['tracked_h']:.2f}h | active_gap={res['not_afk_h']-res['tracked_h']:.2f}h")
    print(f"Categories (h): deep_work={res['totals']['deep_work']/3600:.2f}, distraction={res['totals']['distraction']/3600:.2f}, neutral={res['totals']['neutral']/3600:.2f}")
    print(f"Traps: zero_dur(win,afk)={res['zero_events']} | overlap_trimmed={res['overlap_min']:.2f}m\n\n--- TOP 15 APPS / TITLES ---")
    for (app, title, cat), sec in res["top15"]:
        print(f"{sec/60:6.1f}m | {cat:11s} | {app[:22]:22s} | {title[:60]}")
    print("\n--- 10 RANDOM TIME BLOCKS ---")
    for s, e, app, title, cat in sorted(random.sample(res["blocks"], min(10, len(res["blocks"])))):
        print(f"{s:%m-%d %H:%M:%S}..{e:%H:%M:%S} ({(e-s).total_seconds():5.0f}s) | {cat:11s} | {app[:18]:18s} | {title[:45]}")

if __name__ == "__main__":
    main()
