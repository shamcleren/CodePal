# 产品截图与演示视频

[产品页](https://shamcleren.github.io/CodePal/?lang=zh)从 `main/docs` 发布。中英文截图与 18 秒英文演示展示主分支，使用模拟数据。下载入口指向[最新正式版](https://github.com/shamcleren/CodePal/releases/latest)。某个版本的发布说明应使用对应标签的截图。

## 更新截图

在 macOS 上进入仓库根目录，运行以下命令。

```sh
npm ci
npm run build
npm run promo:capture
```

脚本使用临时用户目录、示例 Git 仓库和模拟额度数据启动 Electron，保存前检查画面文字。请逐张确认没有个人路径、账号、密钥、过期提示、文字截断或空图表。请勿使用个人工作区拍摄。

| `docs/assets/` 下的文件 | 展示内容 |
| --- | --- |
| `owner-dashboard.png` | 跨产品投入、完成周期和管理决策（独立的模拟 Orca 数据） |
| `session-board.png` | 待关注、运行中和刚完成的会话 |
| `codepal-dashboard-preview.png` | 项目列表、分支、状态筛选和固定额度 |
| `session-briefing.png` | 最新请求、下一步、原始记录和交接 |
| `command-search.png` | ⌘K 搜索 |
| `quotas-overview.png` | 剩余额度、预测和趋势 |
| `analytics-overview.png` | 用量趋势和费用估算 |
| `work-review.png` | 按项目回顾会话和 Git 记录 |
| `settings-focus.png` | 工具接入和只读 MCP 审计 |

中文截图使用 `-zh.png` 后缀。脚本同时更新兼容图 `hero-main.png`、演示分镜和 `promo/remotion-codepal/public/screens/` 下的英文素材。

## 同步发布预览

1. 按[视频说明](../../promo/remotion-codepal/README.md)用同批截图生成封面和 MP4，检查五个场景，尤其是额度页滚动。
2. 核对两份 README、仓库简介和 `docs/index.html` 中的主分支提示、安装条件、隐私说明和下载链接。
3. 用 `?lang=en` 和 `?lang=zh` 检查本地产品页，测试窄屏、键盘切换、图片放大与视频播放。页面使用本地资源，无需统计脚本、外部字体或构建步骤。
4. 运行 `npm run verify:gate`。推送后检查 Pages 部署和线上链接。更新网站与发布桌面安装包分别进行。
