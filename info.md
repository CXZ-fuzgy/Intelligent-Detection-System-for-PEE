# 工程信息（PEE4.0.0）

劳保智检 PEE4.0.0 的单栈工程说明，供开发/维护参考；用户操作见 `使用说明.md`、`运行说明.md`。

## 技术栈

- 运行时：Node.js 20+（本机验证 v24.19.0，npm 11.x）；浏览器端运行时只需要 Node.js 或 Python 3.10+ 启动静态服务。
- 前端：React 19、TypeScript 5.9、Vite 7、Tailwind CSS 3.4、shadcn 风格组件、tRPC React Query（localLink）、Zod。
- 本机数据：IndexedDB `laobao-safety` v4（19 个仓库）；无服务端、无数据库连接串。
- 推理：onnxruntime-web（WASM + `public/ort/` 外部胶水），模型在 `public/models/`。
- 桌面/移动：Electron 33（`electron/`，固定端口 46800）、Capacitor 7（`android/`）。
- 二维码：`qrcode-generator@2.0.4`（本机离线生成工位定位码）。

## 常用命令

```bash
npm install
npm run dev            # Vite 开发服务器（默认 3000；无 COOP/COEP，勿用于数据验收）
npm run check          # tsc -b
npm test               # Vitest
npm run build          # vite build → dist/public（不再产出 dist/boot.js）
npm start              # node 启动服务.mjs
npm run test:e2e / test:334 / test:soak
```

## 目录结构

```text
src/
  App.tsx                 路由与页面装配
  components/             Shell（导航/版本）、通用组件、CameraPicker、RoiEditor 等
  hooks/                  useCamera 等
  lib/detection/          ONNX 引擎、场景检测、部位、跟踪、报警、渲染
  lib/generic/            通用标定类型/模板/规则/数据流/自测/客户端
  lib/local/              IndexedDB、业务处理器、审计、回流、能力矩阵、模型注册、训练/蒸馏/评测
  lib/*                   通用工具（PDF 导出、告警声音等）
  pages/                  检测端/训练端/系统页面
  providers/trpc.tsx      tRPC localLink（AppRouter 类型见 lib/local/routerTypes.ts）
public/                   模型、ORT WASM、语音、图标、manifest
electron/                 桌面壳（端口 46800）与 after-pack 版本信息
tests/                    单元/端到端/性能/长稳脚本与夹具
verification/             基线报告、整改契约、验收资料（基线数据只读）
archive/                  已归档旧栈与历史文档（见 archive/README.md）
tools/yolo_train.py       外部可选 YOLO 适配器（不参与本机训练）
```

## 代码约定与边界

- 唯一生效栈是 `src/` 前端单栈；不要重新引入 `api/`、`db/`、`contracts/`、`native/` 或 `dist/boot.js`。
- 版本：对外 `PEE4.0.0`/`package.json` `4.0.0`；通用标定配置 `schemaVersion: "3.3.4"` 是结构兼容标识，不要当应用版本。
- 能力：6 个种子类别中只有安全帽/反光背心/手套由本机模型支持；本机训练产出 `LOCAL-DETECT`（非 YOLO）。
- tRPC 客户端类型由 `src/lib/local/routerTypes.ts` 维护；旧 `api/router.ts` 已归档。若页面用到新 procedure，请在
  `routerTypes.ts` 登记（类型约束/运行时校验由 `handleLocalOperation` 承担）。
- 业务数据、图片、模型、供应商密钥均在本机 IndexedDB；AI apiKey 明文存储的风险已在界面与文档说明。
- 测试必须真实：性能无 inference、LLM 无服务/0 标注都判失败；应用内自测用真实模型与独立 holdout。
- 改动后至少执行 `npm run check`、`npm test`、`npm run build`；端到端脚本需要先启动 46800 服务。
