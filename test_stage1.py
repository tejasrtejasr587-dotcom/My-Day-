"""Synthetic sanity tests for Stage 1 AFK merge, overlaps, timezones, and schemas."""
from datetime import datetime, timedelta, timezone
import stage1_check as s1

TEST_CFG = {
    "deep_apps": ["code.exe"],
    "deep_titles": ["github", "arxiv"],
    "distractions": ["youtube", "x.com"],
    "browsers": ["chrome.exe"],
}

def run_tests():
    w_start = datetime(2026, 11, 28, 0, 0, tzinfo=s1.IST)
    w_end = w_start + timedelta(hours=2)
    # 1. Cross-midnight UTC -> IST (18:30Z = 00:00 IST), overlapping AFK, zero-duration event
    raw_afk = [
        {"timestamp": "2026-11-27T18:30:00Z", "duration": 3600, "data": {"status": "not-afk"}},      # 00:00-01:00 IST
        {"timestamp": "2026-11-27T19:00:00Z", "duration": 1800, "data": {"status": "not-afk"}},      # 00:30-01:00 IST (overlap)
        {"timestamp": "2026-11-27T19:30:00.123456789Z", "duration": 1800, "data": {"status": "afk"}},# 01:00-01:30 IST (afk)
        {"timestamp": "2026-11-27T20:00:00Z", "duration": 0, "data": {"status": "not-afk"}},         # zero-duration
    ]
    # 2. Overlapping window events + browser title without domain + distraction
    raw_win = [
        {"timestamp": "2026-11-27T18:30:00Z", "duration": 3600, "data": {"app": "Code.exe", "title": "main.py"}},        # 00:00-01:00 (00:00-00:20, 00:30-01:00 = 50m after overlap)
        {"timestamp": "2026-11-27T18:50:00Z", "duration": 600, "data": {"app": "chrome.exe", "title": "Watch - YouTube"}},# 00:20-00:30 (10m distraction)
        {"timestamp": "2026-11-27T19:30:00Z", "duration": 1800, "data": {"app": "chrome.exe", "title": "Pull Request #4"}},# 01:00-01:30 during AFK -> 0m counted!
        {"timestamp": "2026-11-27T19:45:00Z", "duration": 0, "data": {"app": "Code.exe", "title": "heartbeat"}},          # zero-duration
    ]
    res = s1.analyze_events(raw_win, raw_afk, w_start, w_end, TEST_CFG)
    assert round(res["not_afk_h"], 6) == 1.0, res["not_afk_h"]
    assert round(res["tracked_h"], 6) == 1.0, res["tracked_h"]
    assert round(res["totals"]["deep_work"], 3) == 3000.0, res["totals"]
    assert round(res["totals"]["distraction"], 3) == 600.0, res["totals"]
    assert round(res["totals"]["neutral"], 3) == 0.0, res["totals"]
    assert round(res["overlap_min"], 3) == 10.0, res["overlap_min"]
    assert res["zero_events"] == (1, 1), res["zero_events"]

    # 3. Trap check: browser title lacking domain "x.com" -> falls into neutral unless title token added
    assert s1.classify("chrome.exe", "Home / X", TEST_CFG) == "neutral"
    assert s1.classify("Code.exe", "youtube_notes.md", TEST_CFG) == "deep_work"

    # 4. Loud failure check: naive timestamp without timezone offset must raise ValueError
    try:
        s1.parse_ts("2026-11-28T00:00:00")
        raise AssertionError("Expected ValueError for naive timestamp")
    except ValueError:
        pass

    # 5. Loud failure checks: unlocked definitions and unknown AFK status
    try:
        s1.parse_events([{"timestamp": "2026-11-28T00:00:00Z", "duration": 10, "data": {"status": "idle"}}], w_start, w_end, "afk")
        raise AssertionError("Expected ValueError for unknown AFK status")
    except ValueError:
        pass
    try:
        s1.main()
        raise AssertionError("Expected SystemExit when DEFINITIONS_LOCKED is False")
    except SystemExit:
        pass

    print("PASS: All synthetic sanity checks matched expected totals.")
    print(f"  not_afk={res['not_afk_h']:.2f}h, tracked={res['tracked_h']:.2f}h, deep_work={res['totals']['deep_work']/60:.1f}m, distraction={res['totals']['distraction']/60:.1f}m, overlap_trimmed={res['overlap_min']:.1f}m, zero_skipped={res['zero_events']}")

if __name__ == "__main__":
    run_tests()
