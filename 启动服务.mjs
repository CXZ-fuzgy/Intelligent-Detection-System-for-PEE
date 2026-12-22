/**
 * 劳保智检本机启动器（零依赖，只需要 Node.js）。
 *
 * 固定监听 127.0.0.1:46800，保证 IndexedDB 的 origin 稳定；关闭窗口/进程后
 * 数据仍然保留。不需要 MySQL、Python、npm install，dist/public 已经是构建产物。
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { exec } from "node:child_process";
import { fileURLToPath } from "node:url";
import { handleYoloApi } from "./yolo-train-api.mjs";

const HOST = "127.0.0.1";
// 默认 46800；可用 PORT=46810 临时指定（自动化测试/多实例用）
const PORT = Number(process.env.PORT || 46800);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "dist", "public");
const URL_APP = `http://${HOST}:${PORT}/`;

const MIME = {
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
};

// WASM 多线程（onnxruntime-web）需要 SharedArrayBuffer，必须跨源隔离。
// 三个模型都在本机同源加载，加这两个头不影响其他资源。
const CROSS_ORIGIN_ISOLATION = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

function openBrowser() {
  const command =
    process.platform === "win32"
      ? `start "" "${URL_APP}"`
      : process.platform === "darwin"
        ? `open "${URL_APP}"`
        : `xdg-open "${URL_APP}"`;
  exec(command, error => {
    if (error) console.log(`请手动用浏览器打开：${URL_APP}`);
  });
}

function serve(req, res) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, URL_APP).pathname);
  } catch {
    res.writeHead(400);
    res.end("Bad Request");
    return;
  }
  // YOLO 微调训练 API：模型产生走 Python 后端，其余仍走浏览器本地 IndexedDB
  if (pathname.startsWith("/api/yolo/")) {
    if (handleYoloApi(req, res, pathname)) return;
  }
  if (pathname === "/") pathname = "/index.html";
  const filePath = path.normalize(path.join(ROOT, pathname));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.stat(filePath, (error, stat) => {
    if (error || !stat.isFile()) {
      // SPA 回退：/live、/login 等前端路由都返回 index.html
      fs.readFile(path.join(ROOT, "index.html"), (readError, data) => {
        if (readError) {
          res.writeHead(404);
          res.end("未找到 dist/public/index.html，请先运行“构建前端.bat”");
          return;
        }
        res.writeHead(200, {
          ...CROSS_ORIGIN_ISOLATION,
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(data);
      });
      return;
    }
    res.writeHead(200, {
      ...CROSS_ORIGIN_ISOLATION,
      "Content-Type": MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "Content-Length": stat.size,
      "Cache-Control": "no-store",
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  });
}

function banner() {
  console.log("");
  console.log("============================================================");
  console.log("  劳保智检 · 本机版 PEE4.0.0");
  console.log("  地址： " + URL_APP);
  console.log("  数据： 保存在浏览器 IndexedDB，仅本机可见");
  console.log("  停止： 关闭本窗口，或双击“停止劳保智检.bat”");
  console.log("============================================================");
  console.log("");
}

if (!fs.existsSync(path.join(ROOT, "index.html"))) {
  console.error("未找到 dist/public/index.html。");
  console.error("请确认压缩包完整，或在源码目录运行：npm install && npm run build:web");
  process.exit(1);
}

const server = http.createServer(serve);
server.on("error", error => {
  if (error.code === "EADDRINUSE") {
    console.log("已有劳保智检实例在运行，直接打开浏览器。");
    openBrowser();
    process.exit(0);
  }
  console.error("启动失败：", error.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  banner();
  if (process.env.NO_BROWSER !== "1") openBrowser();
});
