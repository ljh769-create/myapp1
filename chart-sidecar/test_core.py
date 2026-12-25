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
    m.set_summary(j["id"], {"주소증": "요약"}, len(j["text"]))
    assert m.next_to_summarize() is None

def test_live_summary_interval():
    m, c = mk()
    m.add_text("a", 1000); c.t = 1010
    assert m.next_to_summarize() is not None       # 처음 요약은 summary_at=0 이라 바로
    j = m.next_to_summarize(); m.set_summary(j["id"], {"주소증": "x"}, len(j["text"]))
    m.add_text("b", 1020); c.t = 1030
    assert m.next_to_summarize() is None            # 간격(120초) 전
    c.t = 1200; m.add_text("c", 1190)
    assert m.next_to_summarize() is not None

def test_edit_not_overwritten_and_merge():
    m, c = mk()
    m.add_text("a", 1000); m.add_text("b", 1500)
    a, b = m.list()[1], m.list()[0]
    m.set_summary(a["id"], {"주소증": "AI가 쓴 것", "치료": "침"}, 1)
    m.edit_section(a["id"], "주소증", "내가 고침")
    m.set_summary(a["id"], {"주소증": "AI가 다시 씀", "치료": "침, 뜸"}, 1)
    s = [x for x in m.list() if x["id"] == a["id"]][0]
    assert s["sections"]["주소증"] == "내가 고침" and s["sections"]["치료"] == "침, 뜸"  # 고친 항목만 보존
    assert "내가 고침" in s["summary"] and "침, 뜸" in s["summary"]
    m.resummarize(a["id"]); m.set_summary(a["id"], {"주소증": "AI"}, 1)
    assert [x for x in m.list() if x["id"] == a["id"]][0]["sections"]["주소증"] == "AI"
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

def test_parse():
    from summarize import parse, join, ALL
    raw = 'xx {"주소증": "우측 무릎 통증 호소함.", "치료": ["침", "뜸"], "기타": "무시"} yy'
    d = parse(raw)
    assert list(d) == ALL and d["치료"] == "침\n뜸" and d["현병력"] == ""
    assert join(d).startswith("주소증\n우측") and "현병력" not in join(d)
    d2 = parse('{"경과기록": "우측 슬관절 통증 호소함."}')
    assert d2["경과기록"].startswith("우측 슬관절") and "경과기록" not in join(d2)  # 풀버전 복사에는 섞이지 않음
    assert parse("json 아님") == {}


def _fake(handler_body):
    from http.server import BaseHTTPRequestHandler, HTTPServer
    seen = {}
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_POST(self):
            seen["path"] = self.path; seen["ctype"] = self.headers["Content-Type"]
            seen["body"] = self.rfile.read(int(self.headers["Content-Length"]))
            out = json.dumps(handler_body(seen)).encode()
            self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(out)
    srv = HTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, seen

def test_whisper_server_backend():
    from audio import ServerTranscriber
    srv, seen = _fake(lambda s: {"text": " 무릎이 아파요 "})
    tr = ServerTranscriber(f"http://127.0.0.1:{srv.server_port}", "한의원")
    audio = (np.random.randn(16000) * 0.1).astype("float32")
    assert tr(audio) == "무릎이 아파요"
    assert seen["path"] == "/inference" and b"RIFF" in seen["body"] and "multipart/form-data" in seen["ctype"]
    assert 'name="language"'.encode() in seen["body"]
    srv.shutdown()

def test_summarize_openai_and_ollama():
    from summarize import summarize
    js = '{"주소증": "허리 통증 호소함."}'
    srv, seen = _fake(lambda s: {"choices": [{"message": {"content": js}}]})
    d = summarize("허리가 아파요", f"http://127.0.0.1:{srv.server_port}", "m", api="openai")
    assert d["주소증"].startswith("허리") and seen["path"] == "/v1/chat/completions"
    srv.shutdown()
    srv, seen = _fake(lambda s: {"message": {"content": js}})
    d = summarize("허리가 아파요", f"http://127.0.0.1:{srv.server_port}", "m")
    assert d["주소증"].startswith("허리") and seen["path"] == "/api/chat"
    srv.shutdown()


def test_openai_audio_backend_and_factory():
    from audio import OpenAIAudioTranscriber, make_transcriber
    srv, seen = _fake(lambda s: {"text": "침 치료 받았어요"})
    tr = OpenAIAudioTranscriber(f"http://127.0.0.1:{srv.server_port}", "cohere-transcribe-2.0")
    assert tr((np.random.randn(16000) * 0.1).astype("float32")) == "침 치료 받았어요"
    assert seen["path"] == "/v1/audio/transcriptions" and b"cohere-transcribe-2.0" in seen["body"] and b"RIFF" in seen["body"]
    srv.shutdown()
    class Cfg: WHISPER_BACKEND = "openai"; ASR_URL = "http://127.0.0.1:1"; ASR_MODEL = "m"
    assert isinstance(make_transcriber(Cfg), OpenAIAudioTranscriber)
