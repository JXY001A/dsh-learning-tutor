# 团子机器人输入卡顿与白屏修复报告

日期：2026-12-22 · 分支：`feat/m3-workbench-experience`

## 1. 结论

本次同时处理了用户反馈的两个问题：

1. **输入卡顿**：`LessonWorkspace` 订阅了每次按键都会变化的 `aiInput`，导致每个字符都重渲染整个课程工作区（长讲义、20 条助教消息、ReadingNotes 等），`TutorDrawer` 自己又订阅了一次。修复后只有输入框所在的 `TutorDrawer` 重渲染。
2. **打开课程后白屏**：新的 `PersonalBubbles` 直接 `import '@/client/styles/personal-bubbles.css'`，Vite 把它抽成独立的 `dist/dsh-learning-tutor.css`；DSH 插件实际只注入 `index.css?inline`，这个独立 CSS 文件从未加载。`.lr-pbOverlay` 因此没有 `position:absolute; width:0; height:0`，气泡定位校正 effect 永远追不上 `getBoundingClientRect()`，无限 `bumpFrame` 直到 React error #185（Maximum update depth exceeded），整棵工作区被卸载成白屏。

## 2. 输入卡顿

### 根因

- `src/client/components/LessonWorkspace.tsx` 原来有 `const aiInput = useWorkspace(state => state.aiInput)`。
- 输入框的 `onChange` 调用 `setAiInput`；该 selector 每按一次键都会触发 `LessonWorkspace` 重渲染。
- 这层重渲染覆盖了 `LessonMarkdown`、`ReadingNotes`、`TutorDrawer` 等；`LessonMarkdown` 虽然是 memo，但 `askMarkdownCode` / `jumpToHeading` 等回调每次渲染都会重建，memo 不能保护它。`TutorDrawer` 本身也订阅了 `aiInput`，等于多层重复重渲染。

### 修复

- 移除 `LessonWorkspace` 对 `aiInput` 的订阅，只保留 `TutorDrawer` 的 `useWorkspace(state => state.aiInput)`。
- 保留“发送报错后修改草稿会自动收起错误提示”的行为：`LessonWorkspace` 只在存在带 snapshot 的 `tutorErrors` 时，在 effect 里 `store.subscribe` 检查 `aiInput` / `aiQuote` 变化，不再参与每次按键的 React 渲染。
- 增加回归测试 `tests/client/tutor-input-render.test.tsx`：渲染真实 `LessonReader`，在输入框逐字输入，断言 `LessonMarkdown` 渲染次数不增加（修复前该断言计数 2→3 失败）。
- `tests/client/LessonReader.test.tsx` 增加“修改草稿会清除可重试的插入错误”的行为测试。

### 实测（Vite visual harness + Headless Chrome CDP；1160×900，讲义 1251 个 DOM 节点，20 条助教消息 4818 个节点，逐字 18 字符，间隔 60ms）

| 指标 | 修复前 | 修复后（首轮 / 最终复测） |
|---|---:|---:|
| `Input.insertText` 命令耗时 avg | 33.4 ms | **6.0 / 7.0 ms** |
| 命令耗时 max | 61.3 ms | **10.1 / 18.7 ms** |
| 帧间隔 p95 | 16.8 ms | **16.7 / 16.8 ms** |
| 最大帧 | 50.1 ms | **16.8 / 16.8 ms** |
| >50 ms 长帧 | 1 | **0** |
| Long Task 数 | 2（最长 59 ms） | **0** |
| Trace EventDispatch total / max | 548.3 / 58.8 ms | **78.8 / 5.7 ms**（最终 92.7 / 5.2 ms） |
| Trace FunctionCall total / max | 543.2 / 58.7 ms | **70.6 / 5.6 ms**（最终 81.3 / 5.0 ms） |

证据：`input-lag-evidence/input-before.json`、`input-lag-evidence/input-after.json`；可复跑 `node scripts/m3-input-perf-check.mjs after`（before 需对修复前源码跑）。基准场景为 `tests/visual/main.tsx` 新增的 `m3-input-bench`（19.4 KB 讲义 + 20 条消息）。

## 3. 打开课程白屏

### 定位过程

- 为恢复 UI 重载了插件，随后“继续学习”打开课程时右侧学习工作台变白；正文、助教输入框都不再出现，但会话主界面仍可操作。说明只是 `LessonReader` 子树崩溃，不是 Host 挂掉。
- 先给 `LessonReader` 增加 ErrorBoundary（保留为防御性改动）；下一次复现得到：
  - `Minified React error #185`（Maximum update depth exceeded）
  - 栈顶直接落在 `PersonalBubbles` 的 `useLayoutEffect` 里的 `bumpFrame(value => value + 1)`。
- 在 effect 中临时记录校正数值后再次复现，得到第 7 次尝试时：`dx=-32, dy=-6751`，`container.top=138`、`overlay.top=6889`，`overlay.style.left=-192px`、`top=-40506px` 仍不收敛；且 `overlay` 的 `getBoundingClientRect()` 是 716×97 而不是 CSS 规定的 0×0。
- 这说明 `.lr-pbOverlay` 的样式根本没生效。检查构建产物：`dist/dsh-learning-tutor.css` 包含 `.lr-pbOverlay`（1 处），是 Vite 从 `PersonalBubbles.tsx` 的裸 CSS import 抽出来的独立 chunk；DSH 的 `apply.tsx` 只注入 `styles/index.css?inline`，独立 CSS 文件不随插件加载。没有 `position:absolute` 时，overlay 是普通文档流块，改 `style.left/top` 对 `getBoundingClientRect()` 不起作用 → effect 单调调整 → 无限 setState。

### 修复

- `src/client/styles/index.css` 增加 `@import "./personal-bubbles.css";`，让气泡样式进入 `styles/index.css?inline` 的内联样式入口。
- 删除 `src/client/components/PersonalBubbles.tsx` 里裸的 CSS import，避免 Vite 再产出独立 CSS 文件。重新构建后 `dist/` 不再有 `.css` 文件，`dist/client.js` 中内联了 `lr-pbOverlay` 样式。
- 增加 `tests/client/personal-bubbles-style.test.ts` 锁定这个不变量（index.css 引入、组件不裸 import、overlay 必须 absolute + 0 尺寸）。
- 保留 `LessonReaderErrorBoundary`：以后任何渲染错误会显示「学习工作台显示异常」、错误栈与「重试」按钮，不再静默白屏；并 `console.error` 记录组件栈。

### 真实 DSH 验证

- 重载学习教程插件后，点击右侧「继续学习：learn-embedding」→ 第 1 课正常渲染；打开助教抽屉，底部「继续追问，或划选新内容提问…」输入框正常出现；未出现 ErrorBoundary，无 React #185。
- 截图：`input-lag-evidence/real-dsh-after-fix.jpg`。

## 4. 回归验证

- `npm run check` 全通过：typecheck、lint（0 error，2 条既有 warning）、**52 个测试文件 / 400 个测试**、build、`check:package`、`check:runtime`（16 个 Chrome runtime case）。
- 额外复跑输入基准，结果见上表。
- 未提交、未发布、未调用付费模型。

## 5. 涉及文件

- `src/client/components/LessonWorkspace.tsx`：移除 aiInput 订阅，改为错误存在时的命令式订阅。
- `src/client/components/LessonReader.tsx`：渲染 ErrorBoundary。
- `src/client/styles/index.css`：引入 `personal-bubbles.css`。
- `src/client/components/PersonalBubbles.tsx`：删除裸 CSS import。
- `tests/client/tutor-input-render.test.tsx`（新）：逐字输入不重渲染讲义。
- `tests/client/personal-bubbles-style.test.ts`（新）：CSS 内联打包不变量。
- `tests/client/LessonReader.test.tsx`：错误提示随草稿修改清除。
- `tests/visual/main.tsx`：`m3-input-bench` 场景。
- `scripts/m3-input-perf-check.mjs`（新）：输入性能基准。
- `input-lag-evidence/`：before/after 数据与真实 DSH 截图。
