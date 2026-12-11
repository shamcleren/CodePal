## Quota Dashboard Layout, Survival-to-Reset Pacing & Unified Trend Labels · 订阅额度排版、重置存活预测与统一趋势图例

- **Fixed Quota Dashboard Grid & Full-Width Trend Chart**: Widened provider card minimum track (`min(270px, 100%)`) with horizontal overflow protection so cards never clip off the right edge; fixed `AccountQuotaTrend` `ResizeObserver` zero-width lock so the trend SVG always spans the full card width cleanly with end-of-line markers and cleaner gridlines.
- **Hide Unconnected Providers (e.g. Claude)**: Automatically hides unconfigured/unconnected provider cards (such as Claude when Claude Code `statusLine` is not active) and removes them from the Quota Trend provider switcher once at least one active provider is connected.
- **Survival-to-Reset Pacing & Overage Math**: Upgraded burn-rate pacing to explicitly answer whether each quota window will survive until reset at the current pace—showing shortfall time before reset, projected overage percentage, and sustainable safe burn rate (`≤ X%/h`) when burning too fast, or projected remaining percentage at reset when on track; separated active "Won't last to reset" alerts from already-depleted secondary buckets in the top summary bar.
- **Unified Tooltip & Legend Formatting**: Eliminated the blank model cell on Antigravity's second Gemini row (`Gemini · 每周`) and standardized all hover tooltips and chart legends to a clean 3-column layout (`swatch · unified label · percentage`).

中文｜CodePal v1.4.9 全面优化了「订阅额度」页面的排版、燃速预测直观度与趋势图可读性：
- **修复卡片溢出与趋势图缩在左侧**：调整额度卡片网格列宽与横向溢出保护，彻底消除右侧卡片被裁切和标题换行拥挤；修复额度趋势图 `ResizeObserver` 在隐藏态误锁 `260px` 宽度的 bug，让图表铺满整个卡片宽度并增强网格线与终点标记。
- **未接入的 Claude 自动隐藏**：当已有其他已连通额度来源时，自动隐藏未接入的 Claude 空占位卡片，并同步从趋势图筛选栏中移除。
- **更直观的「能否撑到重置」燃速预测**：按当前燃速与距离重置时间直接计算能否撑到重置——撑不到时展示「约 X 耗尽 · 提前 Y（缺口 Z%）」与「当前速率 vs 安全线 ≤ X%/h」；能撑到时展示「预计重置时余 X%」；顶部领航栏将「按当前速率撑不到重置」与「已耗尽」清晰分列，不再混淆。
- **统一图例与悬停提示格式**：修复 Antigravity 第二行 `Gemini · 每周` 左侧模型名为空白的问题，悬停卡片与底部图例统一采用三列齐整格式（`线条图例 · 统一名称 · 百分比`）。
