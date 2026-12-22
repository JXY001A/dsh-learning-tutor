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
