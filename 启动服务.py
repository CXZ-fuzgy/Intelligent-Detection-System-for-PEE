"""劳保智检 PEE4.0.0 本机启动器（Python 兜底版，无第三方依赖）。

用法：python 启动服务.py

与 node 版 启动服务.mjs 等价：只监听 127.0.0.1:46800，静态服务 dist/public，
并带同样的跨源隔离响应头（onnxruntime-web 多线程 WASM 需要）。Python 版
仅作为没有 Node.js 时的兜底入口，二者读写同一 origin 的 IndexedDB。
"""
from __future__ import annotations

import http.server
import os
import socketserver
import sys
import threading
import time
import webbrowser

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HOST = "127.0.0.1"
# 默认 46800；与 node 版一致，可用 PORT 临时指定（自动化测试/多实例用）
PORT = int(os.environ.get("PORT", "46800"))
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dist", "public")
URL = f"http://{HOST}:{PORT}/"

MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
    ".onnx": "application/octet-stream",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".webmanifest": "application/manifest+json",
}


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def guess_type(self, path):
        ext = os.path.splitext(path)[1].lower()
        return MIME.get(ext, "application/octet-stream")

    def end_headers(self):
        # 与 启动服务.mjs 一致：WASM 多线程需要 SharedArrayBuffer 跨源隔离。
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        target = self.translate_path(self.path)
        if os.path.isdir(target) or not os.path.exists(target):
            if not os.path.splitext(self.path)[1]:
                self.path = "/index.html"
        return super().do_GET()

    def log_message(self, fmt, *args):
        return


def main():
    if not os.path.isfile(os.path.join(ROOT, "index.html")):
        print("未找到 dist/public/index.html。")
        print("请确认压缩包完整，或在源码目录运行：npm install && npm run build:web")
        return 1
    try:
        with socketserver.ThreadingTCPServer((HOST, PORT), Handler) as httpd:
            print("=" * 60)
            print("  劳保智检 · 本机版 PEE4.0.0（Python 启动器）")
            print(f"  地址： {URL}")
            print("  数据： 保存在浏览器 IndexedDB，仅本机可见")
            print("  停止： 关闭本窗口，或双击“停止劳保智检.bat”")
            print("=" * 60)
            print()
            if os.environ.get("NO_BROWSER") != "1":
                threading.Timer(0.8, lambda: webbrowser.open(URL)).start()
            httpd.serve_forever()
    except OSError as error:
        if getattr(error, "errno", None) in (10048, 98):
            print("已有劳保智检实例在运行，直接打开浏览器。")
            webbrowser.open(URL)
            time.sleep(1)
            return 0
        print("启动失败：", error)
        return 1
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    sys.exit(main())
