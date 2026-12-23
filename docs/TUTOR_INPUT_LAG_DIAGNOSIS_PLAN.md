# 团子机器人输入框卡顿调查与优化方案

日期：2026-12-22  
范围：只完成调查与方案，未修改业务源码、未提交、未调用付费模型；所有实验均在隔离的 Vite harness、隔离 DSH Web Home 和隔离 Electron profile 中完成，未接触真实课程/会话数据。

## 1. 结论

1. **上一轮修复的主因确实生效**：`LessonWorkspace` 不再订阅每次按键都变化的 `aiInput`。当前逐键输入的主线程成本在合成场景与隔离的真实 DSH Electron 中都在 **4–5ms**，没有出现 >50ms 长帧或 Long Task。
2. **但输入路径仍然偏重，属于“每次按键都触发整窗渲染 + 两次强制布局”的结构**。实测每个字符仍会：
   - 重渲染整个 `TutorDrawer`（1227 行组件、两条 SVG 猫、全部 hooks/effect 检查）；
   - 在 render 中同步读取一次 `workbenchHost.getBoundingClientRect()`；
   - 在 effect 中把 textarea 设为 `height:auto` 再读取 `scrollHeight` 后写回高度（每键 1 次 `scrollHeight` 强制布局 + 2 次 style 写入 + 共 3 次 DOM mutation）；
   - 写入共享草稿 Map 并通知监听者（若 DSH 同时挂载主页面与侧栏入口，会再渲染一份输入框）；
   - 每次 caret 变化都会唤醒 `selectionchange` 监听器并调度 rAF。
3. 隔离真实 DSH Electron 的 trace 中，**`updateLayoutTree` 已达到约 1.8–2.8ms/键**，是单键 JS 工作里最大的一块。在用户真实 DSH 的完整 DOM/样式、真实会话、更多批注/消息以及真实中文输入法组合输入下，这部分会被放大，表现为输入发涩、候选字跟不上。
4. 因此建议按 **“输入框只渲染输入框、每键不再触发强制布局”** 做最小改造；不重做视觉，不改动草稿/引用/标注/发送语义。

## 2. 实测数据

### 2.1 前序修复（既有证据）

来自 `docs/TUTOR_INPUT_LAG_AND_WHITEBLANK_REPORT.md`、`input-lag-evidence/input-before.json`、`input-after.json`（Vite harness，20 条助教消息，18 字符，逐字 60ms 间隔）：

| 指标 | 修复前 | 修复后 |
|---|---:|---:|
| `Input.insertText` 平均 / 最大 | 33.4 / 61.3 ms | 7.0 / 18.7 ms |
| 最大帧间隔 | 50.1 ms | 16.8 ms |
| Long Task | 2 个（最长 59 ms） | 0 |
| Trace FunctionCall 总耗时 | 543.2 ms | 81.3 ms |

### 2.2 本轮补充诊断（`input-lag-evidence/`）

- Vite harness（20 条消息、深色、大面板 760×1206、页面上额外插入 8000 / 20000 个普通布局节点）：逐键 dispatch 平均 **4.5–4.9ms**，帧 p95 **16.7–16.8ms**，无长帧/Long Task；每个字符固定发生 **1 次 `getBoundingClientRect()`（`.lr-workbench`）+ 1 次 `scrollHeight`（`.lr-tutorTextarea`）+ 3 次 DOM mutation**。
- 隔离真实 DSH Desktop Electron 0.3.0-rc.4（Chrome 152 / Electron 44，新建隔离 `DSH_HOME` + 隔离 `--user-data-dir`，fixture 课程，空会话，深色，无模型调用）：

| 场景 | dispatch 平均 / 最大 | 帧 p95 / 最大 | Long Task | `rect` / `scrollHeight` 次数 |
|---|---:|---:|---:|---:|
| 默认 420×533 | 4.3 / 19.6 ms | 17.3 / 17.7 ms | 0 | 18 / 18 |
| 窄窗 280×360（27 字换行） | 5.5 / 8.4 ms | 17.6 / 17.7 ms | 0 | 28 / 27 |
| 大窗 760×634 | 5.2 / 6.5 ms | 17.4 / 17.6 ms | 0 | 18 / 18 |
| 中文 IME 组合模拟（8 段） | 组合 1.8–5.0 ms；提交 1.9–5.7 ms | 17.5 / 17.7 ms | 0 | — |

- 隔离真实 DSH Web profile（系统 Chrome 159，fixture 课程，深色）：默认/大窗 dispatch **4.4–4.6ms**，帧 p95 **16.7–16.8ms**，无长帧/Long Task。
- 本轮 Electron trace 中 `updateLayoutTree` 总耗时 32.8ms / 18 键（默认）、75.5ms / 27 键（窄窗），即约 **1.8–2.8ms/键**；`dispatchDiscreteEvent` 约 2ms/键，其余是 React/事件处理。

### 2.3 复现边界（必须说明）

上述隔离环境**没有复现出用户截图对应的真实会话+真实 macOS 输入法下的明显卡顿**：合成 `Input.insertText` / IME 事件都很快。因此不能把问题简单归咎于“浏览器渲染整体变慢”；但已确认的逐键结构开销仍然存在，且最可能被真实宿主环境放大。方案同时包含在不修改业务视觉的前提下消除这些开销，以及用真实宿主诊断点确认剩余问题。

## 3. 逐键路径与根因链（源码定位）

1. `TutorDrawer.tsx:208` 订阅 `aiInput`；`textarea` 的 `onChange`（`TutorDrawer.tsx:1200`）调用 `store.setAiInput`，于是**整个 `TutorDrawer`** 重渲染，而非只有输入框。
2. `TutorDrawer.tsx:1092-1094` 在每次 render 中调用 `workbenchHost?.getBoundingClientRect()` 计算机器人样式，产生同步布局读取。
3. `TutorDrawer.tsx:876-879` 的 `useEffect([aiInput, aiOpen, effectiveWidth])` 每次按键执行：
   `area.style.height = 'auto'; area.style.height = Math.min(100, Math.max(43, area.scrollHeight)) + 'px'`，触发强制布局和两次样式写入。
4. `TutorDrawer` 内的 `TutorCatAvatar` 没有 memo，机器人和标题猫两个 SVG 树会随整窗重渲染。
5. `useSharedTutorDraft`（`src/client/lib/tutor-draft.ts:86-106`）在每次 store 变化时写模块级 `Map` 并同步通知同 key 的所有入口；DSH 主页面 + 右侧栏同时存在时，会让另一个 LessonReader 也跟着渲染。
6. `useInlineSelection`（`src/client/lib/inline-selection.ts:71`）、`ReadingNotes` 弹层（`ReadingNotes.tsx` 内 `selectionchange`）和 `LessonWorkspace` 的 `clearAskWithSelection` 都在每次输入框 caret 变化时被唤醒并调度 rAF；当前只是空跑，但仍占用逐键预算。

## 4. 推荐方案

### P0：把逐键路径压到“一个叶子组件 + 零强制布局”

1. **拆出独立 `TutorComposer` 叶子组件**
   - 输入框、citation、发送按钮和高度自适应逻辑移入 `TutorComposer.tsx`；
   - 只有 `TutorComposer` 通过 `useWorkspace(state => state.aiInput)` 订阅输入值（或在组件内部维护本地 draft，再同步到 store）；
   - `TutorDrawer` 本身不再订阅 `aiInput`，只负责窗口、消息列表、标题/机器人；发送、草稿同步通过稳定回调与 store 读取，语义保持不变。
   - 给 `TutorCatAvatar` 加 `memo`，并把机器人 launcher 与标题栏猫拆成稳定子树，输入时不再协调 SVGs。
2. **删除输入框的强制布局**
   - textarea 使用 CSS `field-sizing: content` 实现自动增高（Electron 44 / Chrome 152 支持），保留 `min-height: 43px; max-height: 100px; overflow-y: auto`；
   - 若不支持 `field-sizing`，再保留 JS 兜底，但改为仅按内容换行/宽度变化触发，并用 rAF 合并，不再每键 `height:auto` + `scrollHeight`；
   - 机器人 `robotStyle` 的工作区偏移改由 ResizeObserver/window resize 更新并缓存在 ref，移除 render 中的 `getBoundingClientRect()` 读取。
3. **合并跨入口草稿同步**
   - 本地输入保持同步更新，发送/提交前读取最新值；
   - `useSharedTutorDraft` 向共享 `Map` 的写入与 listener 通知改为 microtask/rAF 或 ~60–120ms 合并；在 `submit`、失焦、切换课程、`compositionend` 时强制 flush；
   - 避免隐藏入口每键重渲染，同时保留现有“不同入口不互相覆盖草稿”的测试语义。
4. **输入时跳过无意义的选区扫描**
   - `useInlineSelection`、`ReadingNotes` 弹层、`clearAskWithSelection` 在 `selectionchange` 中先判断 `document.activeElement` 是否为 `.lr-tutorTextarea` / `input`；是则直接返回；
   - 不改变真实讲义选区行为。

### P1：减少面板重绘面积（仅 P0 不够时再做，视觉保持不变）

- 给 `.lr-tutorShell` / `.lr-tutorBody` 增加 `contain: layout style`（不改阴影与圆角视觉，必要时用伪元素承载外阴影）；
- 给 `.lr-tutorDock` 提升为独立合成层，避免输入文字变化导致整块大面板的渐变/大阴影重绘；
- 保留现有 `prefers-reduced-motion` 与深浅主题样式，不新增 UI 装饰。

## 5. 验收与回归

1. **单测/组件测试**（扩展 `tests/client/tutor-input-render.test.tsx`）：
   - 逐字输入时 `LessonMarkdown`、`ReadingNotes`、`PersonalBubbles`、`TutorDrawer` 非输入子树不重渲染；
   - spy `getBoundingClientRect` / `scrollHeight`，断言输入路径不再逐键读取（`field-sizing` 场景为 0）；
   - 保留草稿跨入口、错误提示清除、发送、中文组合输入的现有测试。
2. **浏览器基准**（扩展现有 `scripts/m3-input-perf-check.mjs`）：
   - 增加 `rectCalls` / `scrollHCalls` / `mutations` 指标；
   - 目标：默认、大窗、窄窗换行、20 条消息场景下，dispatch 平均 ≤3ms、无 >50ms 帧、无 Long Task、每键 `scrollHeight`/`getBoundingClientRect` 读取为 0。
3. **隔离真实 DSH Electron 验证**：
   - 用本轮相同的新 profile + fixture 课程 + 深色/窄窗/大窗/中文 IME 组合输入复测；
   - 如需更接近用户环境，再用临时副本加载真实课程文本（不写回真实库）并加 20 条合成消息，确认仍保持帧预算。
4. **若用户机仍卡**：保留最小化的 `performance.mark` / Long Task 观测点，采集一次真实会话的逐键耗时与 `updateLayoutTree`/`FunctionCall` trace，区分剩余问题在输入法、宿主插件还是真实会话内容；不先在正式界面增加调试功能。

## 6. 证据文件

- 本轮诊断脚本结果：`input-lag-evidence/diagnosis.json`、`dsh-web-default.json`、`dsh-web-big.json`、`dsh-electron-default.json`、`dsh-electron-narrow.json`、`dsh-electron-big.json`、`dsh-electron-ime.json`
- 前序修复数据：`input-lag-evidence/input-before.json`、`input-after.json`、`docs/TUTOR_INPUT_LAG_AND_WHITEBLANK_REPORT.md`
- 相关源码：`src/client/components/TutorDrawer.tsx`、`src/client/lib/tutor-draft.ts`、`src/client/lib/inline-selection.ts`、`src/client/components/ReadingNotes.tsx`、`src/client/styles/tutor.css`

本轮没有改动业务源码；若确认按 P0 实施，建议一次只改“输入叶子组件 + 去除强制布局”并立即用上述指标对比。
