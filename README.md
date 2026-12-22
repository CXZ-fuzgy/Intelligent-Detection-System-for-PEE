# 劳保智检 PEE4.0.0

面向工厂、工地、仓储现场的劳保穿戴智能检测应用。检测端与 AI 训练端共用一套界面，默认**免登录、打开即用**，
全部业务数据保存在当前设备的浏览器 IndexedDB，不依赖 MySQL、对象存储或云端推理服务。

- 应用版本：**PEE4.0.0**（`package.json` semver 为 `4.0.0`）
- 形态：纯前端 React + Vite + TypeScript 单栈；tRPC 使用 `localLink` 直接调用本机处理器
- 唯一入口：`启动劳保智检.bat` → `node 启动服务.mjs`（无 Node 时 `启动服务.py` 兜底）→ `http://127.0.0.1:46800/` → `dist/public`
- 数据：IndexedDB 数据库 `laobao-safety`（version 4），图片/模型以 data URL 存入本机
- 桌面端：`electron/` 同样监听 `46800`，与网页版共用同一 origin 的数据

## 快速开始（无需安装依赖）

1. 双击 `启动劳保智检.bat`，浏览器自动打开 `http://127.0.0.1:46800/`。
2. 停止：双击 `停止劳保智检.bat`（结束 46800 端口进程），或关闭启动窗口。
3. 需要重新构建前端时：`npm install` → `npm run build`（输出 `dist/public`）。

`dist/public` 已包含构建产物、三个 ONNX 模型与 ORT WASM。启动器优先 Node.js（20+），
没有 Node 时自动改用 Python 3.10+ 兜底；两种方式服务同一份 `dist/public`，端口与 origin 完全相同。

> 旧的 `api/`、`db/`、`contracts/`、`native/`、`dist/boot.js`、`yolov8n.pt`、`desktop-launchers/` 与历史文档已移到
> `archive/`，不参与启动/构建/测试。详见 [archive/README.md](archive/README.md)。

## 版本与入口统一（P2-16）

- 对外版本统一为 **PEE4.0.0**；`package.json` 为 `4.0.0`。
- 构建 `npm run build` 只执行 `vite build`，只产出 `dist/public`，**不再生成 `dist/boot.js`**；
  `vite.config.ts` 已移除旧 `api/boot` 开发服务器与 `db`/`contracts` 别名；`tsconfig.json` 已移除旧服务端引用。
- Electron 端口从 45871 改为 **46800**，产品名/文件版本统一为 `劳保智检 PEE4.0.0` / `4.0.0.0`。
- tRPC 客户端类型不再依赖旧 `api/router.ts`：`src/lib/local/routerTypes.ts` 维护当前本机 procedure 树，
  入参/出参保持宽松（any），具体字段以 `src/lib/local/types.ts` 与 handlers 实现为准，procedure 是否存在
  由运行时 `handleLocalOperation` 校验。代价是失去了旧 API 的精确出参类型推断，新增 procedure 须同步登记。
- 数据兼容标识：通用标定配置的 `schemaVersion` 仍为 `"3.3.4"`（配置**结构**版本，不是应用版本），
  导入校验只接受该结构版本；对外界面/文档/启动横幅不再显示 3.3.4。

## 真实能力与边界（请先读）

### 检测

- 本机 ONNX 模型：
  - `ppe.onnx`（约 25 MB）：安全帽、反光背心；
  - `pose.onnx`（约 13.7 MB）：人体框与 17 个关键点（用于人框/头框/左右手框与跟踪）；
  - `ppe6.onnx`（约 11 MB）：取第 0 类作为手套。
- **类别管理种子有 6 类**：安全帽、反光背心、手套、安全绳、防护服、绝缘鞋。
但当前本机模型**只支持安全帽、反光背心、手套** 三项参与自动判定；安全绳、防护服、绝缘鞋属于
  `unsupported`，不能作为工位必需项（创建/编辑工位会被拒绝并列出支持项），也不会被静默当作“缺失”报警。
- 安全帽/反光背心/手套按人（头/躯干/手）判定；静态图片跳过多帧确认，单帧即结论；每次新输入重置检测状态，
  预览、结果卡、报警与记录使用同一结论。同一输入同配置结果一致。
- **安全帽是否佩戴不需要也不会通过“训练任务”来学习**：工位必需项填 `安全帽`，由内置 `ppe.onnx` + 姿态按人判定；
  没戴就是“安全帽缺失”。不要建 `戴头盔/未佩戴安全帽/合格/不合格` 这类**状态类别**——它们不是物体，
  系统会拒绝作为数据集/类别/训练类别（已存在的旧数据在训练入口也会被拒绝）。
- 如果已经发布了效果不好的本机/蒸馏/外部模型，可在「模型发布」页点击 **仅使用内置模型** 一键停用全部已发布模型
  （模型保留为候选可重新发布），检测端立即恢复内置 `ppe.onnx + pose.onnx + ppe6.onnx`。
- 手套、姿态模型加载失败时有明确提示并降级；损坏图片/视频给出明确错误，不产生未处理异常。
- 外部 ONNX 上传在浏览器内用 onnxruntime-web 真实加载校验：自动识别 legacy-ppe（`image [1,3,320,192]` →
  `boxes/scores/class_idx`）与标准 YOLO（`images` → `output0 [1,4+nc,N]`，也兼容转置布局）；类别名数量必须等于 nc。
  不合法直接拒绝。非 ONNX 权重只能存档，不能发布。

### 本机训练 / 蒸馏

- 本机训练产出 **`LOCAL-DETECT`** 轻量检测器：候选区域提取 + 可训练分类器，可本机定位自定义类别
  （**不是 YOLO**，不产生 YOLO 权重，也不做深度网络反传）。训练至少需要 2 个类别。
- 训练/蒸馏指标只在**独立 holdout** 上计算（`metricsSource: "holdout"`），不再用训练集回评或合成红蓝方块充当真实闭环。
- 旧的 `LOCAL-CENTROID` / `LOCAL-DISTILL` 模型没有定位能力，只能做“外观复核”，不能作为目标定位/工位必需项。
- 模型发布/回滚在单个 IndexedDB 事务中完成，回滚恢复上一 published 模型；发布前校验模型可加载。
- 蒸馏为教师→学生的特征空间蒸馏，指标同样来自独立 holdout；蒸馏模型有独立指标结构，不再套用检测对比结构。
- **外部 ONNX 模型**：上传校验会自动识别 `legacy-ppe`（`image [1,3,320,192]` → `boxes/scores/class_idx`）与
  标准 **YOLO** 导出（Ultralytics YOLOv8/v11 `images` → `output0 [1,4+nc,N]`，也兼容转置布局）；类别名数量必须等于类别数 nc。
  即：可以用外部 PyTorch/Ultralytics 在自己的现场图上训练真正的 YOLO 检测器，导出 ONNX 后从「模型发布 → 上传模型」加载；
  上传时类别名按训练类别顺序填写。**应用内“训练任务”仍然只产出 `LOCAL-DETECT` 轻量检测器，不产出 YOLO 权重**；
  两者不要混淆。训练 YOLO 时只框“安全帽/反光背心/手套”等物体；没戴安全帽的图片应留空标签作为负样本，而不是标一个
  “未佩戴安全帽”类别。
- `tools/yolo_train.py` 仅是外部可选适配器（需另装 PyTorch/Ultralytics），不参与本机训练/发布链路。

### 数据与安全

- 所有业务数据、图片、模型、AI 供应商配置都在本机 IndexedDB。**AI 供应商的 API Key 以明文保存在 IndexedDB**，
  仅在本机使用；界面已如实提示该风险，不再声称“仅服务端保存”。请勿在共享/不受信任的电脑上保存生产密钥。
- 系统提供备份导出/恢复与清空重播种；清空浏览器站点数据会丢失本机业务数据，请先导出备份。
- 所有写操作（增删改、上传、发布、回滚、恢复、回流、归档、清空、供应商测试/编辑等）写入统一审计，
  包含操作者（本机管理员）、动作、对象、成功/失败、错误信息与变更前后摘要。
- 反馈/回流（检测、报警、通用运行三处来源）走同一实现：携带来源关联、说明、标签、去重键，原子写入数据集
  并生成反馈记录；空标签作为负样本保留，不会被静默丢弃。

## 导航（22 个导航状态）

- 检测端视图 11 个导航状态：总览、实时检测、通用标定、通用检测、检测记录、问题管理、误检反馈、报警记录、工位与区域，
  以及系统设置、操作审计；
- AI 训练端视图 11 个导航状态：训练总览、数据集、类别管理、现场采图、训练任务、模型发布、模型蒸馏、自动测试、AI 供应商，
  以及系统设置、操作审计；
- 系统设置/操作审计在两个视图中都可进入，两端各 11 个、共 22 个导航状态。独立路由 `/workbench/:id`、`/alarms` 保留。

## 测试与验收

```bash
npm run check                 # tsc -b（TypeScript 类型检查）
npm test                      # Vitest 单元/内核测试
npm run build                 # vite build，输出 dist/public
node 启动服务.mjs             # 启动本机服务（另一个终端）

npm run test:e2e              # 浏览器端到端回归（22 项）
npm run test:334              # PEE4.0.0 通用自定义端到端（含应用内自动测试）
node tests/e2e/perf.mjs       # 12 次检测性能采样：无 inference 时非 0 退出
npm run test:soak             # 长稳（默认 60 分钟，可用 SOAK_MINUTES 调整）
node tests/mock-llm.mjs       # 终端 A：mock LLM（5055）
node tests/e2e/v2-features.mjs# 终端 B：LLM 不可用/0 标注时失败
```

脚本细节与环境变量见 [tests/README.md](tests/README.md)。性能/LLM 等“失败即失败”的原则：
`perf.mjs` 采样不到真实推理耗时不再退出 0；`v2-features.mjs` 在 LLM 服务不可用或标注 0 张时判失败。
应用内自动测试使用真实 ONNX 模型/真实测试图/真实训练产物与独立 holdout，不再使用合成红蓝方块作为通过依据。

完整整改要求见 `verification/baseline-reports/AI代码更改要求_完整版.md`，验收证据以 `verification/` 与
`tests/reports/` 中实际运行记录为准；逐项结论、修改清单、证据与遗留/环境限制见 **`PEE4.0.0-整改交付报告.md`**。

## 目录

- `src/lib/local/`：本机数据层（IndexedDB）、业务处理器、统一审计、能力矩阵、模型注册/校验、训练与蒸馏核心。
- `src/lib/detection/`：ONNX Runtime Web 推理、场景检测（按人部位判定）、跟踪、报警。
- `src/lib/generic/`：通用标定的类型/模板/规则/数据流/自测与通用处理器。
- `src/pages/`：检测端与训练端页面；`src/components/Shell.tsx` 为导航与版本显示。
- `electron/`：桌面端主进程（同端口 46800）与打包后版本信息。
- `public/`：图标、manifest、语音、三个 ONNX 模型、ORT WASM；`dist/public/` 为构建产物。
- `tests/`：Playwright 端到端、性能/长稳脚本、夹具与运行报告；`tests/README.md` 为测试说明。
- `verification/`：基线报告、整改契约与验收证据（不要随意修改基线数据）。
- `archive/`：已归档旧栈与历史文档（见 `archive/README.md`）。
