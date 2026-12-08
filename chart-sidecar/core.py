"""환자(상담) 카드 관리. 순수 로직이라 마이크·모델 없이 테스트할 수 있어요."""
import json
import os
import threading
import time
import uuid

from summarize import CATS, join


class Manager:
    def __init__(self, data_dir, gap_sec, summary_every_sec, retain_days, clock=time.time):
        self.dir = data_dir
        self.gap = gap_sec
        self.every = summary_every_sec
        self.retain = retain_days
        self.clock = clock
        self.lock = threading.RLock()
        os.makedirs(self.dir, exist_ok=True)
        self.path = os.path.join(self.dir, "sessions.json")
        self.sessions = []
        self._load()

    # ---- 저장 ----
    def _load(self):
        try:
            with open(self.path, encoding="utf-8") as f:
                self.sessions = json.load(f)
        except (FileNotFoundError, json.JSONDecodeError):
            self.sessions = []

    def _save(self):
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.sessions, f, ensure_ascii=False)
        os.replace(tmp, self.path)

    def _new(self, ts):
        s = {"id": uuid.uuid4().hex[:8], "started": ts, "last_speech": ts, "status": "active",
             "patient": "", "text": "", "sections": {}, "summary": "", "summary_at": 0.0,
             "summary_len": 0, "edited_keys": [], "copied_at": None}
        self.sessions.append(s)
        return s

    def _get(self, sid):
        return next((s for s in self.sessions if s["id"] == sid), None)

    # ---- 전사 결과 들어오기 ----
    def add_text(self, text, ts=None):
        text = (text or "").strip()
        if not text:
            return
        ts = ts or self.clock()
        with self.lock:
            cur = self._active()
            if cur and ts - cur["last_speech"] > self.gap:
                self._close(cur)
                cur = None
            if not cur:
                cur = self._new(ts)
            cur["text"] = (cur["text"] + "\n" + text).strip()
            cur["last_speech"] = ts
            self._save()

    def _active(self):
        for s in reversed(self.sessions):
            if s["status"] == "active":
                return s
        return None

    def _close(self, s):
        s["status"] = "done"
        s["summary_len"] = -1  # 최종 요약 필요 표시

    def tick(self):
        """1초마다 호출. 말이 오래 끊기면 현재 카드를 확정합니다."""
        with self.lock:
            cur = self._active()
            if cur and self.clock() - cur["last_speech"] > self.gap:
                self._close(cur)
                self._save()

    # ---- 요약 ----
    def next_to_summarize(self):
        """요약이 필요한 카드를 돌려줘요: 확정됐는데 최종 요약 전이거나, 진행 중인데 새 말이 쌓인 경우."""
        with self.lock:
            now = self.clock()
            for s in self.sessions:
                if not s["text"]:
                    continue
                if s["status"] != "active" and s["summary_len"] != len(s["text"]):
                    return dict(s)
                if s["status"] == "active" and len(s["text"]) != s["summary_len"] \
                        and now - s["summary_at"] >= self.every:
                    return dict(s)
            return None

    def set_summary(self, sid, sections, text_len):
        """항목별 요약을 반영해요. 직접 고친 항목은 덮어쓰지 않아요."""
        with self.lock:
            s = self._get(sid)
            if s:
                for k, v in sections.items():
                    if k not in s["edited_keys"]:
                        s["sections"][k] = v
                s["summary"] = join(s["sections"])
                s["summary_at"] = self.clock()
                s["summary_len"] = text_len
                self._save()

    # ---- 화면에서 오는 동작 ----
    def list(self):
        with self.lock:
            return [dict(s) for s in reversed(self.sessions)]

    def edit_section(self, sid, key, value):
        with self.lock:
            s = self._get(sid)
            if s and key in CATS:
                s["sections"][key] = value
                if key not in s["edited_keys"]:
                    s["edited_keys"].append(key)  # 직접 고친 항목은 자동 갱신이 덮어쓰지 않아요
                s["summary"] = join(s["sections"])
                self._save()

    def set_patient(self, sid, name):
        with self.lock:
            s = self._get(sid)
            if s:
                s["patient"] = name[:30]
                self._save()

    def mark_copied(self, sid):
        with self.lock:
            s = self._get(sid)
            if s:
                s["copied_at"] = self.clock()
                self._save()

    def resummarize(self, sid):
        with self.lock:
            s = self._get(sid)
            if s:
                s["edited_keys"] = []
                s["summary_len"] = -1
                self._save()

    def merge_with_previous(self, sid):
        """잘못 나뉜 카드를 바로 앞 카드와 합칩니다."""
        with self.lock:
            i = next((k for k, s in enumerate(self.sessions) if s["id"] == sid), None)
            if not i:
                return False
            prev, cur = self.sessions[i - 1], self.sessions[i]
            prev["text"] = (prev["text"] + "\n" + cur["text"]).strip()
            prev["last_speech"] = cur["last_speech"]
            prev["status"] = cur["status"]
            prev["edited_keys"] = []
            prev["summary_len"] = -1
            prev["copied_at"] = None
            del self.sessions[i]
            self._save()
            return True

    def delete(self, sid):
        with self.lock:
            self.sessions = [s for s in self.sessions if s["id"] != sid]
            self._save()

    def purge_old(self):
        with self.lock:
            limit = self.clock() - self.retain * 86400
            n = len(self.sessions)
            self.sessions = [s for s in self.sessions if s["last_speech"] >= limit]
            if len(self.sessions) != n:
                self._save()
