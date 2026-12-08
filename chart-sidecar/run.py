"""실행: python run.py   (그다음 브라우저에서 http://127.0.0.1:8765)"""
import sys
import threading
import time
import webbrowser

import config as cfg
from core import Manager
from server import make_server
from summarize import summarize


def main():
    mgr = Manager(cfg.DATA_DIR, cfg.SESSION_GAP_SEC, cfg.SUMMARY_EVERY_SEC, cfg.RETAIN_DAYS)
    mgr.purge_old()
    stop = threading.Event()

    def worker():
        last_purge = time.time()
        while not stop.is_set():
            mgr.tick()
            job = mgr.next_to_summarize()
            if job:
                try:
                    out = summarize(job["text"], cfg.OLLAMA_URL, cfg.LLM_MODEL, cfg.LLM_API)
                    mgr.set_summary(job["id"], out, len(job["text"]))
                except Exception as e:  # Ollama 꺼져 있어도 전사는 계속
                    print("요약 실패(Ollama 확인):", e)
                    time.sleep(10)
                continue
            if time.time() - last_purge > 3600:
                mgr.purge_old()
                last_purge = time.time()
            time.sleep(1)

    threading.Thread(target=worker, daemon=True).start()
    srv = make_server(mgr, cfg.PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{cfg.PORT}"
    print("화면:", url)
    if "--no-browser" not in sys.argv:
        webbrowser.open(url)

    from audio import listen
    try:
        listen(cfg, lambda text, ts: mgr.add_text(text, ts), stop)
    except KeyboardInterrupt:
        stop.set()


if __name__ == "__main__":
    main()
