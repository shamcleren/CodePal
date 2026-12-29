# CodePal 2.0 · 钢铁港装配城邦 R03

独立的 3D 生产装配流水线原型与离线评审包，对应统一架构设计文档 [docs/architecture/codepal-world-r03.md](../docs/architecture/codepal-world-r03.md)。日常生产工作继续使用原有 CodePal；本目录使用原生 Three.js + TypeScript，macOS 容器使用 Swift / AppKit / WKWebView，额度预测复用仓库内的纯计算模块。

## 目录结构

```text
world/
├── scripts/build.mjs       # 单文件打包脚本（dist/index.html / preview.html / prototype-r03.html）
├── src/
│   ├── domain/             # 纯 TypeScript 领域模型（model / board / civic / life）
│   ├── scene/              # 纯 Three.js 3D 渲染层（world / industry / people / ocean / parts / skins）
│   └── ui/                 # HUD、抽屉视图与语义样式（main / boardView / civicView / ui.css）
├── review/                 # R03 10 页图文评审稿、feedback.md 与离线打包脚本
├── mac/                    # 原生 Swift / AppKit / WKWebView macOS 容器原型
├── tests/                  # 单元测试、Playwright 浏览器冒烟测试与原生只读冒烟脚本
└── experiments/            # 历史并行探索草稿归档（如 conveyor-floor）
```

## 本地评审与重建

所有构建产物统一输出在 `world/dist/`（已加入 `.gitignore`）：
- 离线试玩单页：`world/dist/prototype-r03.html`
- 完整可分享评审包：`world/dist/CodePal-Foundry-R03.zip`（含 `index.html`、`Design.pdf`、8 张截图、`play.html`、`feedback.md`）

```sh
cd world
npm ci
npm test
npm run standalone
npm run review
```
