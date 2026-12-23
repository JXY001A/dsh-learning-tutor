# 团子机器人输入框卡顿优化实施记录

日期：2026-12-22  
范围：按 `docs/TUTOR_INPUT_LAG_DIAGNOSIS_PLAN.md` 的 P0 执行，未改视觉布局/动画。

## 1. 实施内容

- 新增 `src/client/components/TutorComposer.tsx` 叶子组件：输入框、引用、反馈、发送/停止按钮及高度逻辑独立；仅该组件订阅 `aiInput` / `aiQuote`，整窗、消息列表、机器人和标题栏不再随每次按键重渲染。
- 移除 `TutorDrawer` 的 `aiInput` / `aiQuote` 订阅和旧 textarea 高度 effect；`composingRef` 仍由抽屉与输入框共享以保留输入法 Esc 行为。
- textarea 改用 CSS `field-sizing: content` 自动增高，仅在不支持该属性的引擎保留 rAF 外的兼容兜底。
- `useSharedTutorDraft` 的跨入口草稿写入合并为 80ms 防抖；切换课程、失焦、IME 提交（`compositionend`）和发送清空时强制 flush，并处理了旧回执清空、远端引用更新与切换课程清理时序，避免草稿/引用丢失。
- `useInlineSelection`、阅读标注弹层与 `ask` 清除监听在表单控件内输入时跳过 `selectionchange` 扫描，仍保留阅读区和标注弹层中的真实选区。
- `TutorCatAvatar` 加 `memo`；机器人渲染使用缓存的 workbench 原点，`TutorDrawer` 渲染路径不再读取 `getBoundingClientRect()`。
- 扩展 `scripts/m3-input-perf-check.mjs`，输出 `layout: { rectCalls, scrollHeightReads, mutations }`。
- 扩展 `tests/client/tutor-input-render.test.tsx`：断言逐键输入不读取 `getBoundingClientRect` / `scrollHeight`，不重渲染讲义树。

## 2. 性能对比（Vite harness + Headless Chrome，20 条消息，18 字符，约 60ms/键）

| 指标 | 优化前（既有 `input-after`） | 优化后 |
|---|---:|---:|
| `Input.insertText` 平均 / 最大 | 7.0 / 18.7 ms | **3.5 / 8.5 ms** |
| `getBoundingClientRect` 读取 | 18 次（每键） | **0** |
| `scrollHeight` 读取 | 18 次（每键） | **0** |
| Trace FunctionCall 总耗时 | 81.3 ms | **26.7 ms** |
| Trace EventDispatch 总耗时 | 92.7 ms | **39.9 ms** |
| Trace updateLayoutTree 总耗时 | 13.9 ms | **10.6 ms** |
| 最大帧 / >50ms 长帧 | 16.8ms / 0 | **16.8ms / 0** |
| Long Task | 0 | **0** |

另在真实 Headless Chrome 验证 `field-sizing: content`：单行初始 43px，长文本自动增高到 73px（仍受 max-height 100px 约束），清空后回到 43px。

## 3. 回归验证

- `npm run check`：typecheck 通过；lint 0 error（2 条既有 warning）；**52 个测试文件 / 401 项测试通过**；build、check:package、check:runtime（16 项浏览器运行时检查）通过。
- `npm run visual:check`：通过（7 视口/主题，13 张场景截图、16 项断言、0 errors）。
- `npm run navigation:check`：48/48 断言通过，0 runtime errors。

## 4. 相关文件

- 新增：`src/client/components/TutorComposer.tsx`、`src/client/lib/selection-guard.ts`
- 修改：`src/client/components/TutorDrawer.tsx`、`src/client/components/TutorCatAvatar.tsx`、`src/client/lib/tutor-draft.ts`、`src/client/lib/inline-selection.ts`、`src/client/components/ReadingNotes.tsx`、`src/client/components/LessonWorkspace.tsx`、`src/client/styles/tutor.css`
- 测试/基准：`tests/client/tutor-input-render.test.tsx`、`scripts/m3-input-perf-check.mjs`

## 5. 追加根因：标注高亮 + 猫咪 SVG 无限动画导致整页每帧重绘

在真实 DSH 进一步排查发现：右侧课程页打开且有 8 条助教标注时，即使助教窗口关闭，DSH 渲染进程 CPU 仍持续约 32–41%、GPU 约 15–25%。

- 隐藏全部标注后 CPU 降到约 9%；单独隐藏个人标注仍为约 39%，说明问题来自助教标注渲染路径与页面动画的组合。
- 在隔离真实 Electron 中复制真实课程并注入 8 条标注后复现：渲染进程约 25–28% CPU；CDP trace 显示每秒约 60 次 PrePaint/Commit、132 次 Paint，整页（2560×1640）每帧重绘；当前唯一运行动画是猫咪 SVG `<g>` 的 `lr-cat-wink` 无限 `transform` 动画，同时页面存在 17 个 `::highlight(lr-saved-excerpt)` 范围。暂停该动画后 CPU 立即降到约 0%。
- 修复：移除 `.lr-catBlink` 的静置循环眨眼动画和 `.lr-cat.is-thinking .lr-catHead` 的持续 SVG 位移动画，保留静态眼睛、happy/unread/thinking 状态类与其它一次性/HTML 动画；新增静态 CSS 回归测试 `keeps continuous SVG cat animations disabled to avoid document-wide repaints`。
- 重载真实 DSH 插件后，在同一课程、8 条标注仍显示的情况下：渲染进程 CPU **0.0–0.3%**（原先 32–41%），输入卡顿的持续主线程占用已消除。

## 6. 追加：弹窗打开路径优化

真实 DSH 打开弹窗仍会出现一次性主线程尖峰（55k DOM 下约 3–4 秒高 CPU），定位到三类问题并已修复：

- `LessonWorkspace` 原来订阅 `aiOpen` 导致打开弹窗重渲染整棵课程工作区；改为命令式 store 订阅通知。`TutorWorkspace` 的 `tutorOpen` state 会重渲染外层 `LessonReader/LessonWorkspace`，改为 ref + 命令式 `restoreExisting()`。`LessonMarkdown` 的 `askMarkdownCode/jumpToHeading` 改为稳定 ref 包装，避免 memo 失效。
- 打开动画只保留 `opacity/transform` 的 WAAPI 过渡（160ms），移除标题猫的 `filter: invert()` 动画、`lr-tutorDock` 的 border/box-shadow transition、`.lr-cat` 的 width/height/filter transition 和 `.lr-catEyes` transition；不再在打开路径读取布局。
- `.lr-tutorShell`/`.lr-tutorSurface` 增加 layout/paint containment，降低面板样式/绘制影响范围。
- 新增 `does not re-render the lesson markdown when the tutor popup opens or closes` 回归测试。

隔离 Electron 42k DOM + 7 条标注的复测中，打开弹窗只剩一次约 160ms 的长任务（主要为 Radix/Dialog 挂载引起的样式重算）；进一步隔离该全页重算作为后续 P0-3 观察项。真实 DSH 中打开/关闭不再触发工作区 Markdown 与笔记子树重渲染。

## 7. 架构重构：常驻隔离浮层 + Shadow DOM 猫咪动画

在保留视觉与交互语义的前提下，对团子浮层做了结构级调整：

- **常驻浮层宿主**：`TutorDrawer` 从 `.lr-workbench` 内部移到 `.lr-root` 末尾的 `.lr-tutorOverlayHost` 中，使用视口坐标（不再换算 workbench 原点）；宿主固定满屏、`pointer-events:none`、`contain:layout style paint`，面板和机器人作为子层独立定位。机器人/面板打开不再插入课程工作区 DOM。
- **去掉助教浮层的 Radix Dialog**：改为原生非模态 `role="dialog" aria-modal="false"` + `aria-labelledby`，保留 Esc 关闭（输入法组合输入时忽略）、关闭后焦点回到机器人、外部点击不关闭；面板仍在关闭时卸载，保持既有测试和内存语义。
- **恢复并重写猫咪动画**：
  - 恢复静置眨眼：改为每 6.5s 触发一次约 150ms 的 WAAPI 动画（JS 定时、无持续 CSS 动画），不再让浏览器每帧重绘 SVG。
  - 恢复思考动画 `lr-cat-ponder`：放在 Shadow DOM 内的 HTML 包装层上用 `transform` 驱动，避免 SVG 动画在长讲义 + CSS 高亮下引发整页重绘。
  - 恢复打开/关闭放大/回缩动画：由已保存的 `TutorWindowState` 直接计算机器人到面板的 `matrix()`（零布局读取），替代旧的 `getBoundingClientRect()` 测量式 FLIP；并恢复机器人表情眼睛过渡、Dock 聚焦过渡。
  - 猫咪颜色改为 Shadow DOM 内的 CSS 变量（`--lr-cat-body/--lr-cat-eye`），不再对动画祖先使用 `filter:invert()`；面板打开时隐藏的机器人停止思考动画；`prefers-reduced-motion` 下全部降级。
- 新增/更新的回归断言位于 `tests/client/tutor-cat.test.tsx`、`tests/client/tutor-placement.test.ts`、`scripts/m3-cat-check.mjs`。

## 8. 重构后验证数据

### 8.1 隔离 DSH Desktop 0.3.0-rc.4（Electron 44 / Chrome 152）

环境：隔离 `DSH_HOME=/tmp/dsh-sb-home` + 隔离 `--user-data-dir`，真实课程 fixture，注入 48,000 个噪声节点（页面总计约 50,617 个元素）和 `lr-saved-excerpt` CSS 高亮；无真实模型调用。

| 场景 | 结果 |
|---|---|
| 关闭静置 5s CPU 采样 | `0, 0, 0.2, 0, 3, 0.8`（3s 内 `TaskDuration=0`、`RecalcStyleCount=0`） |
| 打开弹窗后 5s CPU 采样 | `0, 2.4, 5.7, 11.2, 5.3, 5.0`；平均 **4.9%**，峰值 **11.2%** |
| 打开路径 Long Task / >50ms 帧 | **0 个 / 0 个**；最大帧 **25.3ms** |
| 打开路径 `UpdateLayoutTree` | 最大 **17.1ms / 6,790 元素**（不再整页 5 万+ 元素重算） |
| 打开后静置 3s | `TaskDuration=0.079s`，`RecalcStyleCount=1`，`LayoutCount=1` |
| 强制思考状态 3s | 只运行 1 个 Shadow DOM 内 `transform` 动画；CPU 采样约 5–14%，`LayoutCount=0` |
| 关闭后 5s CPU 采样 | 初始关闭清理后稳定到 `0.2%` |

说明：页面刷新后的**第一次点击**若发生在团子机器人上，DSH 宿主自身会因设置 `html[data-input-modality="pointer"]` 触发一次整页样式重算（trace 中命中宿主选择器 `html[data-input-modality="pointer"] body :focus-visible:not(:read-write)`，注入噪声后约 140ms）。先在页面任意位置点击一次、让宿主输入模态落定后，再测打开路径即上表结果；这不是插件浮层的布局/样式开销。

### 8.2 Vite harness

- 输入性能：`Input.insertText` 平均 **3.1ms** / 最大 **9.2ms**，帧 p95 **16.8ms**，Long Task **0**，`getBoundingClientRect` / `scrollHeight` 均为 **0 次**（`scripts/m3-input-perf-check.mjs after`）。
- `scripts/m3-cat-check.mjs`：17/17 通过（含 Shadow DOM 眨眼观测、思考动画、打开/关闭、深色、草稿、减少动效）。
- `scripts/m3-cat-motion-check.mjs after`：21/21 通过。
- `npm run check`：52 个测试文件 / 403 项测试通过；typecheck、lint（0 error，仅 2 条既有 warning）、build、check:package、check:runtime（16 项）通过。
- `npm run visual:check`：7 个视口/主题、13 个场景、16 项断言、0 errors；`npm run navigation:check`：48/48，0 errors。

### 8.3 本轮修改文件

- `src/client/components/LessonWorkspace.tsx`：浮层移出工作区，挂载到唯一常驻宿主。
- `src/client/components/TutorDrawer.tsx`：原生非模态浮层、视口坐标定位、零测量 morph、Esc/关闭语义。
- `src/client/components/TutorCatAvatar.tsx`：Shadow DOM 猫咪、WAAPI 眨眼、HTML 包装层思考动画、主题变量。
- `src/client/styles/tutor.css`：常驻宿主 containment、去除全局 SVG 动画与动画祖先 filter、恢复过渡。
- `tests/client/tutor-cat.test.tsx`、`tests/client/tutor-placement.test.ts`、`scripts/m3-cat-check.mjs`：适配 Shadow DOM 与动画回归。

## 9. 追加根因：长对话历史在打开/输入时被一次性全量挂载

合并后复测确认浮层优化仍在 `main` 和 `dist` 中（`lr-tutorOverlayHost`、Shadow DOM 猫咪、`TutorComposer` 叶子组件均已加载）；进一步用当前真实助教会话数据复现（`session-a652...`，60 条 tutor 消息、约 9.4 万字，含大量 Markdown/公式），问题出在长对话历史渲染：

- 旧逻辑 `LONG_TRANSCRIPT_THRESHOLD/INITIAL_TRANSCRIPT_TAIL/TRANSCRIPT_BATCH` 虽然先挂最近 2 条，但随后会在约 2 秒内每 16ms 自动补 2 条，把全部 60 条历史全部挂载；关闭时还会通过 `handoff` 强制补完全部历史再关闭。
- 真实 60 条历史复现（Vite harness + Headless Chrome）：打开后 `tutorNodes` 33,864，页面总计 34,340 节点；`TaskDuration` **1,287ms**，出现 **2 个 Long Task（69ms / 54ms）**，峰值帧 **50ms**；此时主线程被历史 Markdown/KaTeX 渲染占满，输入自然卡顿。历史挂载完成后逐键输入本身仍是 **2.9ms**。
- 这正是截图中 DOM 约 5.8 万 + CPU 100% 的场景：会话累积到 30 轮问答后，打开弹窗/输入时历史渲染把 CPU 拉满。

修复：

- 打开时只挂载最近 2 条消息，不再自动逐批补全全部历史；
- 在消息列表顶部提供「加载更早消息（还有 N 条）」按钮，每次按 8 条向更早加载，并保持当前阅读锚点；
- 移除长对话关闭时强制补全历史的 `handoff` 路径；
- 修复后同一 60 条真实历史复测：打开后 `tutorNodes` **81**，`TaskDuration` **95ms**，**Long Task 0**，峰值帧 **33.4ms**，逐键输入 **4.1ms**；点击一次加载更早后显示 10 条、按钮剩余 50 条，均正常。
- 新增 `LessonReader` 回归测试：验证长对话只先渲染尾部 2 条、按批加载历史并在加载完后移除按钮。
