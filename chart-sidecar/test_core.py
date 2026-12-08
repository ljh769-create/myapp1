import json, tempfile, threading, urllib.request
from core import Manager
from server import make_server
from audio import Segmenter
import numpy as np

class Clock:
    t = 1000.0
    def __call__(self): return self.t

def mk():
    c = Clock()
    return Manager(tempfile.mkdtemp(), gap_sec=90, summary_every_sec=120, retain_days=7, clock=c), c

def test_split_by_gap():
    m, c = mk()
    m.add_text("안녕하세요", 1000); m.add_text("무릎이 아파요", 1030)
    m.add_text("다음 환자입니다", 1200)  # 170초 공백 -> 새 카드
    s = m.list()
    assert len(s) == 2 and s[1]["status"] == "done" and "무릎" in s[1]["text"]

def test_tick_closes_and_final_summary():
    m, c = mk()
    m.add_text("허리가 아파요", 1000)
    c.t = 1100; m.tick()
    j = m.next_to_summarize(); assert j and j["status"] == "done"
    m.set_summary(j["id"], "요약", len(j["text"]))
    assert m.next_to_summarize() is None

def test_live_summary_interval():
    m, c = mk()
    m.add_text("a", 1000); c.t = 1010
    assert m.next_to_summarize() is not None       # 처음 요약은 summary_at=0 이라 바로
    j = m.next_to_summarize(); m.set_summary(j["id"], "x", len(j["text"]))
    m.add_text("b", 1020); c.t = 1030
    assert m.next_to_summarize() is None            # 간격(120초) 전
    c.t = 1200; m.add_text("c", 1190)
    assert m.next_to_summarize() is not None

def test_edit_not_overwritten_and_merge():
    m, c = mk()
    m.add_text("a", 1000); m.add_text("b", 1500)
    a, b = m.list()[1], m.list()[0]
    m.edit_summary(a["id"], "내가 고침")
    assert m.next_to_summarize()["id"] == b["id"]  # 직접 고친 카드는 건너뜀
    assert m.merge_with_previous(b["id"]) and len(m.list()) == 1
    assert "a" in m.list()[0]["text"] and "b" in m.list()[0]["text"]

def test_purge_and_persist():
    m, c = mk()
    m.add_text("old", 1000); c.t = 1000 + 8 * 86400; m.purge_old()
    assert m.list() == []

def test_segmenter():
    rate = 16000; s = Segmenter(rate, 0.01, 1.0, 30)
    sp = (np.random.randn(8000) * 0.1).astype("float32"); si = np.zeros(8000, "float32")
    outs = [s.push(b) for b in [si, sp, sp, si, si, si]]
    got = [o for o in outs if o is not None]
    assert len(got) == 1 and len(got[0]) >= 16000
    assert s.push(si) is None  # 무음만 오면 아무것도 안 냄

def test_http():
    m, c = mk(); m.add_text("hi", 1000)
    srv = make_server(m, 18765); threading.Thread(target=srv.serve_forever, daemon=True).start()
    d = json.load(urllib.request.urlopen("http://127.0.0.1:18765/api/sessions"))
    sid = d[0]["id"]
    r = urllib.request.Request("http://127.0.0.1:18765/api/action", json.dumps({"op": "copied", "id": sid}).encode(), {"Content-Type": "application/json"})
    urllib.request.urlopen(r)
    assert m.list()[0]["copied_at"]
    bad = urllib.request.Request("http://127.0.0.1:18765/api/action", b"{}", {"Origin": "http://evil.com"})
    try: urllib.request.urlopen(bad); assert False
    except urllib.error.HTTPError as e: assert e.code == 403
    srv.shutdown()
