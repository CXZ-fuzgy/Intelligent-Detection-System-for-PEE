/**
 * YOLO 微调训练桥接（Node 侧）。
 *
 * 上位机服务（启动服务.mjs）把 /api/yolo/* 路由委托给本模块：
 *   POST /api/yolo/train         —— 接收数据集 zip + 训练参数，启动后台训练
 *   GET  /api/yolo/status?id=..  —— 查询某个训练任务进度/日志
 *   GET  /api/yolo/jobs          —— 列出全部训练任务
 *   GET  /api/yolo/artifacts     —— 列出已产出的 ONNX 模型
 *
 * 设计要点：
 *  - 数据集 zip 由前端 exportYolo 生成（store 无压缩），本模块手写 ZIP 解压，零依赖。
 *  - 训练交给 tools/yolo_train.py（Ultralytics），spawn 独立进程，日志实时写入任务状态文件。
 *  - 产物 ONNX + classNames.json 落到 yolo-output/<jobId>/（项目根，不会被前端 build 清空），
 *    前端可通过 /api/yolo/download?id=.. 一键读取字节，也可手动到该目录找文件。
 *  - 任务状态持久化到 yolo-jobs/ 目录，服务重启后可恢复列表。
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const BASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const JOBS_DIR = path.join(BASE_DIR, "yolo-jobs");
const ARTIFACTS_DIR = path.join(BASE_DIR, "yolo-output");
/** 外部来源下载的基础权重（.pt/.onnx）上传目录：可作为继续训练的基础模型 */
const BASE_MODELS_DIR = path.join(BASE_DIR, "yolo-base-models");
const TRAIN_SCRIPT = path.join(BASE_DIR, "tools", "yolo_train.py");
const PYTHON = process.env.PYTHON || "python";
const ALLOWED_BASE_EXT = new Set([".pt", ".pth", ".onnx"]);
const MAX_BASE_BYTES = 500 * 1024 * 1024;

fs.mkdirSync(JOBS_DIR, { recursive: true });
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
fs.mkdirSync(BASE_MODELS_DIR, { recursive: true });

/* ----------------------------- 工具函数 ----------------------------- */

function json(res, status, obj) {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(body);
  // 必须返回 truthy：启动服务.mjs 依据 handleYoloApi 的返回值决定是否短路，
  // 返回 undefined 会让请求继续走静态回退，触发二次写头（ERR_HTTP_HEADERS_SENT）。
  return true;
}

function jobPathSafe(id) {
  return String(id).replace(/[^a-zA-Z0-9_-]/g, "_");
}

function jobPath(id) {
  return path.join(JOBS_DIR, `${jobPathSafe(id)}.json`);
}

function readJob(id) {
  try {
    return JSON.parse(fs.readFileSync(jobPath(id), "utf8"));
  } catch {
    return null;
  }
}

function writeJob(job) {
  fs.writeFileSync(jobPath(job.id), JSON.stringify(job, null, 2), "utf8");
}

function newId() {
  return `yolo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

/* --------------------------- ZIP 解压（store） --------------------------- */

function unzipStore(buffer, destDir) {
  const dv = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let offset = 0;
  let count = 0;
  // 遍历本地文件头，直到中央目录（0x02014b50）
  while (offset + 30 <= buffer.length) {
    const sig = dv.getUint32(offset, true);
    if (sig === 0x02014b50 || sig === 0x06054b50) break;
    if (sig !== 0x04034b50) throw new Error(`非法 ZIP 签名 @${offset}: ${sig.toString(16)}`);
    const method = dv.getUint16(offset + 8, true);
    if (method !== 0) throw new Error(`不支持的 ZIP 压缩方法 ${method}（仅支持 store）`);
    const nameLen = dv.getUint16(offset + 26, true);
    const extraLen = dv.getUint16(offset + 28, true);
    const dataLen = dv.getUint32(offset + 18, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = buffer.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const data = buffer.subarray(dataStart, dataStart + dataLen);

    // 防目录穿越
    const safeName = name.replace(/\\/g, "/").replace(/^(\.\.\/)+/, "");
    const target = path.join(destDir, safeName);
    if (!target.startsWith(destDir)) throw new Error(`ZIP 条目路径非法：${name}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
    count++;
    offset = dataStart + dataLen;
  }
  return count;
}

/* --------------------------- multipart 解析 --------------------------- */

function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    const contentType = req.headers["content-type"] || "";
    const match = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType);
    if (!match) return reject(new Error("缺少 multipart boundary"));
    const boundary = match[1] || match[2];
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks);
        const delim = Buffer.from(`--${boundary}`);
        const fields = {};
        let pos = 0;
        while ((pos = raw.indexOf(delim, pos)) !== -1) {
          const partStart = pos + delim.length;
          if (raw.subarray(partStart, partStart + 2).toString() === "--") break;
          const headerEnd = raw.indexOf("\r\n\r\n", partStart);
          if (headerEnd === -1) break;
          const header = raw.subarray(partStart, headerEnd).toString("utf8");
          const nameMatch = /name="([^"]+)"/.exec(header);
          const fileMatch = /filename="([^"]+)"/.exec(header);
          const contentStart = headerEnd + 4;
          const next = raw.indexOf(delim, contentStart);
          const contentEnd = next === -1 ? raw.length : next;
          // 去掉末尾 \r\n
          let content = raw.subarray(contentStart, contentEnd);
          if (content.length >= 2 && content[content.length - 2] === 13 && content[content.length - 1] === 10) {
            content = content.subarray(0, content.length - 2);
          }
          if (nameMatch) {
            fields[nameMatch[1]] = {
              filename: fileMatch ? fileMatch[1] : null,
              data: content,
              text: content.toString("utf8"),
            };
          }
          pos = next === -1 ? raw.length : next;
        }
        resolve(fields);
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

/* --------------------- 外部基础模型权重（继续训练） --------------------- */

function safeBaseName(name) {
  return path.basename(String(name ?? "")).replace(/[^a-zA-Z0-9._-]/g, "_");
}

function listBaseModels() {
  return fs.readdirSync(BASE_MODELS_DIR, { withFileTypes: true })
    .filter(entry => entry.isFile() && ALLOWED_BASE_EXT.has(path.extname(entry.name).toLowerCase()))
    .map(entry => {
      const full = path.join(BASE_MODELS_DIR, entry.name);
      const stat = fs.statSync(full);
      return {
        name: entry.name,
        path: full,
        sizeBytes: stat.size,
        format: path.extname(entry.name).toLowerCase().replace(".", ""),
        createdAt: stat.mtime.toISOString(),
      };
    })
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** 训练时把"已上传权重名"解析成绝对路径，交给 ultralytics YOLO(model) 继续训练。 */
function resolveBaseModel(value) {
  const raw = String(value ?? "yolo11n.pt").trim();
  const found = listBaseModels().find(model => model.name === raw || model.path === raw);
  return found ? found.path : raw;
}

/* --------------------------- 训练进程管理 --------------------------- */

const running = new Set();

function startTraining(job) {
  const workDir = path.join(JOBS_DIR, job.id, "data");
  const outDir = path.join(ARTIFACTS_DIR, job.id);
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  // 解压数据集
  try {
    const zipPath = path.join(JOBS_DIR, job.id, "dataset.zip");
    const count = unzipStore(fs.readFileSync(zipPath), workDir);
    job.log = `数据集已解压：${count} 个文件`;
  } catch (e) {
    job.status = "failed";
    job.log = `数据集解压失败：${e.message}`;
    writeJob(job);
    return;
  }

  const dataYaml = findDataYaml(workDir);
  if (!dataYaml) {
    job.status = "failed";
    job.log = "数据集中未找到 data.yaml（请用「导出 YOLO」生成的数据集）";
    writeJob(job);
    return;
  }

  job.status = "running";
  job.stage = "preparing";
  job.startedAt = new Date().toISOString();
  job.dataYaml = dataYaml;
  writeJob(job);

  const args = [
    TRAIN_SCRIPT,
    "--data", dataYaml,
    // 已上传的外部权重解析为绝对路径；YOLO(model).train() 即为基于该模型继续训练
    "--model", resolveBaseModel(job.baseModel || "yolo11n.pt"),
    "--epochs", String(job.epochs || 30),
    "--imgsz", String(job.imgsz || 640),
    "--batch", String(job.batch || 16),
    "--device", job.device || "cpu",
    "--project", path.join(outDir, "runs"),
    "--name", "train",
    "--export-onnx",
  ];
  if (job.teacher) args.push("--teacher", job.teacher);

  const child = spawn(PYTHON, args, { cwd: BASE_DIR, windowsHide: true });
  running.add(job.id);
  let logBuf = "";
  const appendLog = chunk => {
    const text = chunk.toString("utf8");
    logBuf += text;
    // 只保留最近 12000 字符，避免状态文件过大
    if (logBuf.length > 12000) logBuf = logBuf.slice(-12000);
    job.log = logBuf;
    // 从 ultralytics 输出里提取进度。
    // 新版 Ultralytics 的 epoch 进度是表格行（带 ANSI 转义与前导空格）：
    //   "       1/40         0G      2.233      5.958  ...  640: 3% ..."
    // 旧写法 /Epoch\s+(\d+)\/(\d+)/ 匹配不到（"Epoch" 在表头，数字在下一行），
    // 导致任务明明在训练、进度条却一直停在 0。这里按表格行匹配，并兼容旧格式。
    const plain = logBuf.replace(/\x1b\[[0-9;]*[A-Za-z]/g, ""); // 去掉 ANSI 颜色/清屏码
    const tableEpoch = [...plain.matchAll(/^\s*(\d+)\/(\d+)\s+\d+(?:\.\d+)?G\s/gm)].pop();
    const headerEpoch = [...plain.matchAll(/Epoch\s+(\d+)\/(\d+)/g)].pop();
    const epochMatch = tableEpoch || headerEpoch;
    if (epochMatch) {
      const cur = Number(epochMatch[1]);
      const total = Number(epochMatch[2]) || (job.epochs || 30);
      job.progress = Math.min(99, Math.round((cur / total) * 100));
      job.stage = "training";
    } else if (/Downloading|download/i.test(plain)) {
      // 下载权重/字体资源阶段：给一个明确阶段标记，避免看起来像卡死
      job.stage = "preparing";
    }
    writeJob(job);
  };
  child.stdout.on("data", appendLog);
  child.stderr.on("data", appendLog);
  child.on("error", err => {
    job.status = "failed";
    job.log = `${logBuf}\n[启动失败] ${err.message}`;
    writeJob(job);
    running.delete(job.id);
  });
  child.on("close", code => {
    running.delete(job.id);
    if (code === 0) {
      // 收集产物：找到 best.onnx，连同 classNames.json 复制到 outDir 根
      const onnx = findFileRecursive(path.join(outDir, "runs"), f => f.endsWith(".onnx"));
      if (onnx) {
        const dest = path.join(outDir, "model.onnx");
        fs.copyFileSync(onnx, dest);
        job.artifact = {
          onnx: `/api/yolo/download?id=${encodeURIComponent(job.id)}`,
          onnxPath: dest,
        };
        const sidecar = path.join(path.dirname(onnx), "classNames.json");
        if (fs.existsSync(sidecar)) {
          const destSidecar = path.join(outDir, "classNames.json");
          fs.copyFileSync(sidecar, destSidecar);
          try {
            job.artifact.classNames = JSON.parse(fs.readFileSync(destSidecar, "utf8"));
          } catch {
            job.artifact.classNames = [];
          }
        }
        job.status = "completed";
        job.progress = 100;
        job.log = `${logBuf}\n[完成] ONNX 已产出：${job.artifact.onnx}`;
      } else {
        job.status = "failed";
        job.log = `${logBuf}\n[失败] 训练结束但未找到导出的 ONNX 文件`;
      }
    } else {
      job.status = "failed";
      job.log = `${logBuf}\n[失败] 训练进程退出码 ${code}`;
    }
    job.finishedAt = new Date().toISOString();
    writeJob(job);
  });
}

function findDataYaml(root) {
  const direct = path.join(root, "data.yaml");
  if (fs.existsSync(direct)) return direct;
  const found = findFileRecursive(root, f => path.basename(f) === "data.yaml");
  return found || null;
}

function findFileRecursive(dir, predicate) {
  if (!fs.existsSync(dir)) return null;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (predicate(full)) return full;
    }
  }
  return null;
}

/* ----------------------------- 路由处理 ----------------------------- */

export function handleYoloApi(req, res, pathname) {
  const url = new URL(req.url, "http://127.0.0.1");

  if (pathname === "/api/yolo/env" && req.method === "GET") {
    return json(res, 200, {
      python: PYTHON,
      script: TRAIN_SCRIPT,
      scriptExists: fs.existsSync(TRAIN_SCRIPT),
      baseModelsDir: BASE_MODELS_DIR,
    });
  }

  // 外部来源下载的权重上传/列表：上传后即可作为「基础模型」继续训练
  if (pathname === "/api/yolo/base-models" && req.method === "GET") {
    return json(res, 200, { models: listBaseModels(), dir: BASE_MODELS_DIR });
  }

  if (pathname === "/api/yolo/base-models" && req.method === "POST") {
    parseMultipart(req)
      .then(fields => {
        const field = fields.model || fields.file;
        if (!field || !field.data.length) return json(res, 400, { error: "缺少权重文件" });
        const name = safeBaseName(field.filename || "model.pt");
        if (!ALLOWED_BASE_EXT.has(path.extname(name).toLowerCase())) {
          return json(res, 400, { error: "基础模型权重仅支持 .pt / .pth / .onnx" });
        }
        if (field.data.length > MAX_BASE_BYTES) {
          return json(res, 400, { error: "权重文件不能超过 500MB" });
        }
        const target = path.join(BASE_MODELS_DIR, name);
        fs.writeFileSync(target, field.data);
        const stat = fs.statSync(target);
        return json(res, 200, {
          model: {
            name,
            path: target,
            sizeBytes: stat.size,
            createdAt: stat.mtime.toISOString(),
          },
        });
      })
      .catch(e => json(res, 400, { error: e.message }));
    return true;
  }

  if (pathname === "/api/yolo/train" && req.method === "POST") {
    parseMultipart(req)
      .then(fields => {
        const zipField = fields.dataset || fields.file;
        if (!zipField || !zipField.data.length) return json(res, 400, { error: "缺少数据集 zip" });
        const id = newId();
        const jobDir = path.join(JOBS_DIR, id);
        fs.mkdirSync(jobDir, { recursive: true });
        fs.writeFileSync(path.join(jobDir, "dataset.zip"), zipField.data);
        const job = {
          id,
          status: "queued",
          progress: 0,
          stage: "queued",
          log: "任务已入队",
          name: fields.name?.text || "YOLO 微调",
          baseModel: fields.baseModel?.text || "yolo11n.pt",
          epochs: Number(fields.epochs?.text || 30),
          imgsz: Number(fields.imgsz?.text || 640),
          batch: Number(fields.batch?.text || 16),
          device: fields.device?.text || "cpu",
          teacher: fields.teacher?.text || null,
          createdAt: new Date().toISOString(),
        };
        writeJob(job);
        json(res, 200, { id, status: "queued" });
        setImmediate(() => startTraining(job));
      })
      .catch(e => json(res, 400, { error: e.message }));
    return true;
  }

  if (pathname === "/api/yolo/download" && req.method === "GET") {
    const id = url.searchParams.get("id");
    if (!id) return json(res, 400, { error: "缺少任务 id" });
    const onnx = path.join(ARTIFACTS_DIR, jobPathSafe(id), "model.onnx");
    if (!fs.existsSync(onnx)) return json(res, 404, { error: "产物不存在" });
    const stat = fs.statSync(onnx);
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": stat.size,
      "Content-Disposition": `attachment; filename="model.onnx"`,
      "Cache-Control": "no-store",
    });
    fs.createReadStream(onnx).pipe(res);
    return true;
  }

  if (pathname === "/api/yolo/status" && req.method === "GET") {
    const id = url.searchParams.get("id");
    const job = id ? readJob(id) : null;
    if (!job) return json(res, 404, { error: "任务不存在" });
    return json(res, 200, job);
  }

  if (pathname === "/api/yolo/jobs" && req.method === "GET") {
    const jobs = fs.readdirSync(JOBS_DIR)
      .filter(f => /^yolo-.*\.json$/.test(f))
      .map(f => {
        try { return JSON.parse(fs.readFileSync(path.join(JOBS_DIR, f), "utf8")); } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return json(res, 200, jobs);
  }

  if (pathname === "/api/yolo/artifacts" && req.method === "GET") {
    const jobs = fs.readdirSync(JOBS_DIR)
      .filter(f => /^yolo-.*\.json$/.test(f))
      .map(f => {
        try { return JSON.parse(fs.readFileSync(path.join(JOBS_DIR, f), "utf8")); } catch { return null; }
      })
      .filter(j => j && j.status === "completed" && j.artifact)
      .map(j => ({ id: j.id, name: j.name, createdAt: j.createdAt, ...j.artifact }));
    return json(res, 200, jobs);
  }

  if (pathname.startsWith("/api/yolo/")) {
    return json(res, 404, { error: "未知 YOLO API" });
  }
  return false;
}
