"""화면(웹)과 API. 이 PC에서만(127.0.0.1) 열려요."""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))


def make_server(mgr, port):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, code, body, ctype):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/api/sessions":
                return self._send(200, json.dumps(mgr.list(), ensure_ascii=False).encode(), "application/json")
            if self.path in ("/", "/index.html"):
                with open(os.path.join(HERE, "ui.html"), "rb") as f:
                    return self._send(200, f.read(), "text/html; charset=utf-8")
            self._send(404, b"not found", "text/plain")

        def do_POST(self):
            if self.path != "/api/action":
                return self._send(404, b"not found", "text/plain")
            # 다른 사이트가 이 주소로 몰래 보내는 걸 막아요
            if self.headers.get("Origin") not in (None, f"http://127.0.0.1:{port}", f"http://localhost:{port}"):
                return self._send(403, b"forbidden", "text/plain")
            n = int(self.headers.get("Content-Length") or 0)
            try:
                d = json.loads(self.rfile.read(n) or b"{}")
            except ValueError:
                return self._send(400, b"bad json", "text/plain")
            op, sid = d.get("op"), d.get("id")
            if op == "section":
                mgr.edit_section(sid, str(d.get("key", "")), str(d.get("value", "")))
            elif op == "patient":
                mgr.set_patient(sid, str(d.get("value", "")))
            elif op == "copied":
                mgr.mark_copied(sid)
            elif op == "resummarize":
                mgr.resummarize(sid)
            elif op == "merge":
                mgr.merge_with_previous(sid)
            elif op == "delete":
                mgr.delete(sid)
            else:
                return self._send(400, b"unknown op", "text/plain")
            self._send(200, b"{}", "application/json")

    return ThreadingHTTPServer(("127.0.0.1", port), H)
