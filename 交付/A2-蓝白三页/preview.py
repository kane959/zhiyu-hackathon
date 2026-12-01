"""Run the blue and white A2 preview on loopback with a dedicated demo database."""
import argparse
from contextlib import closing
import http.cookiejar
import json
import os
from pathlib import Path
import socket
import sys
import tempfile
import threading
from urllib.request import HTTPCookieProcessor, ProxyHandler, Request, build_opener
from uuid import uuid4
import webbrowser

HERE = Path(__file__).resolve().parent
APP = HERE / "app"
BASELINE = "ae0355c9e25365ed112e497b14fcdc32c7af0fd4"
DEMO_KEY = "a2_blue_preview_fixture"
PREVIEW_ID = "zhiyu-a2-blue-preview-20261201"

sys.path.insert(0, str(APP))
import server as app


def api_client(origin):
    jar = http.cookiejar.CookieJar()
    opener = build_opener(ProxyHandler({}), HTTPCookieProcessor(jar))

    def call(path, payload=None):
        data = None if payload is None else json.dumps(payload, ensure_ascii=False).encode()
        headers = {} if data is None else {"Content-Type": "application/json", "Origin": origin}
        with opener.open(Request(f"{origin}/api/{path}", data=data, headers=headers), timeout=8) as response:
            return json.load(response)

    return call


def demo_fixture(origin):
    with closing(app.connect_live()) as db, db:
        row = db.execute("SELECT v FROM meta WHERE k=?", (DEMO_KEY,)).fetchone()
        if row:
            return json.loads(row[0])

    source = json.loads((HERE / "card.json").read_text(encoding="utf-8-sig"))
    dev = api_client(origin)
    workspace = dev("workspace")
    project = dev("projects", workspace["example"])
    pid = project["projectId"]
    run = dev(f"projects/{pid}/runs", {"mode": "synthetic", "requestId": "blue-demo"})
    candidate = next(item for item in run["candidates"] if item["judgment"] == "适配")
    card = dev(f"projects/{pid}/publish", {
        **source, "runId": run["runId"], "candidateId": candidate["id"],
    })
    card_path = f"cards/{card['slug']}"
    for status, step, note in (
        ("done", "", "在示例访谈稿第 3 行找到了支持结论的原话。"),
        ("blocked", "核对候选原话", "找到候选后，还需要回原稿再次核对上下文。"),
    ):
        reader = api_client(origin)
        reader(card_path)
        event = {"version": card["version"]}
        reader(f"{card_path}/visit", event)
        reader(f"{card_path}/open", event)
        reader(f"{card_path}/feedback", {
            **event, "status": status, "step": step, "note": f"【演示】{note}",
            "submissionId": str(uuid4()),
        })

    fixture = {"project": pid, "slug": card["slug"]}
    with closing(app.connect_live()) as db, db:
        db.execute("INSERT INTO meta(k, v) VALUES(?, ?)", (DEMO_KEY, json.dumps(fixture)))
    return fixture


class PreviewServer(app.ThreadingHTTPServer):
    if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
        allow_reuse_address = False

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class PreviewHandler(app.Handler):
    def redirect(self, location, owner=None):
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Cache-Control", "no-store")
        if owner:
            self.send_header("Set-Cookie", self.cookie("zhiyu_dev", owner))
        self.send_header("Content-Length", "0")
        self.end_headers()

    def static(self, path):
        fixture = self.server.fixture
        if path == "/preview/status":
            return self.respond(200, {"id": PREVIEW_ID, "ready": bool(fixture), "qa": self.server.qa})
        if path in ("/preview", "/preview/", "/preview/feedback", "/preview/dashboard"):
            if not fixture:
                return self.respond(503, {"error": "正在准备本地试用卡。"})
            slug = fixture["slug"]
            if path == "/preview/dashboard":
                return self.redirect(f"/#result/{fixture['project']}/{slug}", self.server.demo_owner)
            suffix = "?view=feedback" if path == "/preview/feedback" else ""
            return self.redirect(f"/t/{slug}{suffix}")
        if path == "/a2.css":
            return self.respond(200, (APP / "a2.css").read_bytes(), "text/css; charset=utf-8")
        return super().static(path)


def existing_preview(origin):
    try:
        opener = build_opener(ProxyHandler({}))
        with opener.open(origin + "/preview/status", timeout=1) as response:
            status = json.load(response)
        return status.get("id") == PREVIEW_ID and status.get("ready") is True and status.get("qa") is False
    except (OSError, ValueError, AttributeError):
        return False


def run(args, data):
    data.mkdir(parents=True, exist_ok=True)
    app.DB = data / "preview.sqlite3"
    os.environ.update({
        "ZHIYU_HOSTS": "localhost,127.0.0.1",
        "ZHIYU_TRUST_PROXY": "0",
        "ZHIYU_SECURE_COOKIE": "0",
        "ZHIYU_BUILD": BASELINE[:7] + "-blue-local",
        "ZHIYU_RATE_READER": "240",
        "ZHIYU_RATE_DEV": "240",
    })

    def reuse_preview(origin):
        if args.qa or not args.port or not existing_preview(origin):
            return False
        print(f"预览已运行：{origin}/preview", flush=True)
        if args.open:
            webbrowser.open(origin + "/preview")
        return True

    requested_origin = f"http://127.0.0.1:{args.port}"
    if reuse_preview(requested_origin):
        return
    try:
        httpd = PreviewServer(("127.0.0.1", args.port), PreviewHandler)
    except OSError as exc:
        if reuse_preview(requested_origin):
            return
        raise SystemExit(f"无法启动预览：{exc}。可使用 --port 另选一个本机端口。") from exc

    with httpd:
        origin = f"http://127.0.0.1:{httpd.server_port}"
        os.environ["ZHIYU_PUBLIC_ORIGIN"] = origin
        httpd.fixture = None
        httpd.qa = args.qa
        app.init()
        worker = threading.Thread(target=httpd.serve_forever, daemon=True)
        worker.start()
        try:
            fixture = demo_fixture(origin)
            with closing(app.connect_live()) as db, db:
                httpd.demo_owner = db.execute(
                    "SELECT owner FROM projects WHERE id=?", (fixture["project"],)
                ).fetchone()[0]
                db.execute(
                    "INSERT OR IGNORE INTO meta(k,v) VALUES('demo_owner',?)",
                    (httpd.demo_owner,),
                )
            httpd.fixture = fixture
            print(f"READY {origin}/preview", flush=True)
            if args.open:
                webbrowser.open(origin + "/preview")
            worker.join()
        except KeyboardInterrupt:
            pass
        finally:
            httpd.shutdown()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4191, help="loopback port (0: automatic)")
    parser.add_argument("--open", action="store_true", help="open the reader trial in your browser")
    parser.add_argument("--qa", action="store_true", help="use a temporary demo database for QA")
    args = parser.parse_args()
    if args.qa:
        with tempfile.TemporaryDirectory(prefix="zhiyu-blue-") as temporary:
            run(args, Path(temporary))
    else:
        run(args, HERE / "local-data")


if __name__ == "__main__":
    main()
