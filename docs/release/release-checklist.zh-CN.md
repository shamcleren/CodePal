# 发布检查清单

这份清单是给当前维护者使用的最终发布前检查表。

它不是路线图，也不是 release notes。它的目标只有一个：

在真正发一个版本出去之前，快速确认哪些事已经完成，哪些事还不能跳过。

## 当前建议的使用方式

发版前，按下面顺序过一遍：

1. 先过工程验证
2. 再过发布资产
3. 再过文档与 release 页面
4. 如果本次要做正式可信分发，再过签名 / notarization / 自动收尾校验

## A. 工程验证

这些是发版前的最小基线：

- [ ] `npm run lint`
- [ ] `npm test`
- [ ] `npm run build`

这些是当前仓库已经建议保留的扩展验证：

- [ ] `npm run test:e2e`
- [ ] `npm run dist:mac`
  - 预期已自动串起 app notarization、最终 DMG notarization，以及 app 级别 `codesign` / notarization 校验

如果是通过 GitHub 流程发版，还应确认：

- [ ] GitHub Actions `CI` workflow 最近一次为绿色
- [ ] GitHub Actions `E2E` workflow 最近一次为绿色，或你明确接受本次跳过的理由
- [ ] 推送 release tag 后，持续关注 GitHub Actions，直到 tag 对应的 `Release` workflow、分支 `CI`、分支 `E2E` 全部进入最终状态
- [ ] 任意 GitHub Actions 失败时，先查看失败日志并修复 / 重新推送；不要只因为 tag 已推送就把本次发版视为完成

## B. 发布资产

当前最重要的发布资产不是设置页，而是 dashboard 主图。

建议至少确认：

- [ ] `docs/assets/hero-main.png` 已更新为当前推荐截图
- [ ] README 中主图已指向 `docs/assets/hero-main.png`
- [ ] 截图没有敏感账号信息、路径或不该暴露的内容

可选项：

- [ ] `docs/assets/settings-focus.png` 已准备好，并且它确实提供额外价值
- [ ] 已核对 `docs/assets/codepal-demo.mp4` 的画面和说明，区分主分支预览与正式版功能

## C. README 与 Release 页面

发版前至少确认：

- [ ] `README.md` 已对齐当前产品状态
- [ ] `README.zh-CN.md` 已对齐当前产品状态
- [ ] 本次版本的 `docs/release/notes/release-notes-vX.Y.Z.md` 可直接用于 GitHub Release
- [ ] release notes 足够短，可放进应用内更新面板：只写 3 到 5 个重点变化，不写完整 commit 清单或长篇背景
- [ ] release notes 使用 Markdown 正文，不要把 HTML 片段直接暴露给应用内更新面板
- [ ] release notes 中的下载文件名与实际版本号一致

特别注意：

- [ ] 不要把还没做完的 roadmap 内容写成已交付能力
- [ ] 不要保留已经过时的“当前限制”描述
- [ ] 如果需要完整 changelog，把细节放到 `docs/context/current-status.md` 或独立设计 / handoff 文档里，不要塞进 release notes

## D. 当前版本边界确认

发版前要确认你自己接受这些边界仍然存在：

- [ ] CodePal 仍然是 monitoring-first，不是完整控制台
- [ ] Claude quota 仍然不是 authoritative live source，而是 token-first + last-known snapshot
- [ ] Cursor / CodeBuddy payload 校准仍在继续扩展
- [ ] Windows 还不在当前交付范围内

如果这些边界发生变化，先改文档，再发版。

## E. macOS 测试 / 应急分发

只有当你明确在做非正式测试分发，或因为凭据问题临时跳过正式收尾校验时，才使用这一节。

- [ ] `npm run dist:mac` 产物已生成
- [ ] `release/` 中 `.zip` / `.dmg` 可正常产出
- [ ] `release/` 中包含 `.zip.blockmap` / `.dmg.blockmap`
- [ ] `release/` 中包含 `latest-mac.yml`
- [ ] GitHub Release assets 中包含 `.zip` / `.dmg` / blockmap / `latest-mac.yml`
- [ ] 从上一稳定版客户端执行应用内更新检查，能发现本次版本
- [ ] 主界面更新按钮会在发现更新、下载中、已下载或失败时出现，无更新时不常驻
- [ ] 设置页已完成实机视觉检查：接入、显示、用量、维护、支持都没有明显过满或过空
- [ ] macOS 菜单栏 tray icon 尺寸正常，暗色 / 亮色模式下清晰可见
- [ ] 如果使用了 `CODEPAL_SKIP_RELEASE_FINISH=1`，release notes 和 README 明确标注这不是正式可信分发
- [ ] 你接受本次不是当前正式发布基线，只用于内部测试或应急验证

## F. macOS 正式可信分发

正式发布或对外分发时，完整检查这一节。

- [ ] `Developer ID Application` 证书已可见
  - 验证命令：`security find-identity -v -p codesigning`
- [ ] `npm run dist:mac` 产物不再回退到 ad-hoc，并且自动收尾脚本没有报错
- [ ] `codesign --display --verbose=4` 确认签名身份正确
- [ ] notarization 已提交并通过
- [ ] 最终 `.dmg` 已 `notarytool submit --wait` 并返回 `Accepted`
- [ ] 最终 `.zip` 由已签名 app bundle 重新打包，随后再完成 notarization、`.zip.blockmap` 与 `latest-mac.yml` 刷新
- [ ] `node scripts/verify-mac-release-assets.cjs release` 已通过；该脚本会解开 `.zip`、挂载 `.dmg`，并对两边的 `.app` 跑 `codesign --verify` 与 `spctl --assess`
- [ ] GitHub Release 草稿上传后，先下载最终 `.zip` / `.dmg` 到本机或 CI 临时目录，重新运行 `node scripts/verify-mac-release-assets.cjs <下载目录>`，确认 GitHub 上的最终资产与本地校验一致
- [ ] `codesign --verify` 与 app 级别 notarization 校验通过
- [ ] README / release notes / current-status 没有保留测试分发或待签名表述

如果这一节有任意一项没完成，就不要把本次构建叫作正式签名 / 公证版本。

## G. 发布后回收

发版结束后，建议顺手完成：

- [ ] 更新 release notes 中真正发出的版本描述
- [ ] 更新 `docs/context/current-status.md` 的验证状态
- [ ] 如果本次修掉了已知 gap，同步修改对应文档
- [ ] 把本次不做的内容明确留在 roadmap，而不是散落在聊天记录里

## 当前最重要的现实判断

在今天这个项目状态下：

- v1.1.11 是当前已发基线；后续不要再把 v1.0.x 或早期 v1.1.x 文档写成当前发版目标
- 工程验证、README、Release 文案、CI / E2E 入口、updater metadata 校验，已经是当前发布基线的一部分
- 正式分发仍然依赖 Developer ID 与 notary 凭据保持可用，并且每次 release 都应重新验证 `Accepted`
- 新版本 release notes 应放在 `docs/release/notes/`，不要再放回 `docs/` 顶层

所以如果你正在判断“下一个最值得投入的发布工作是什么”，答案是：

1. 保持 `Developer ID Application` 和 notary 凭据可用
2. 每次 release 都跑通 `npm run dist:mac` 并确认 notarization 返回 `Accepted`
3. 确认 `.dmg` / `.zip` / blockmap / `latest-mac.yml` 与版本号一致
4. 用上一稳定版客户端验证应用内更新发现和升级
5. 发布后同步 `docs/context/current-status.md`，避免功能与文档再次脱节
