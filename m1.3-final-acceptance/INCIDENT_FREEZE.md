# 插件导致 DSH 卡死事件（已定位并修复）

## 现象

点击学习教程中的正式课程卡片后，DSH Desktop Renderer CPU 持续接近单核满载、内存上涨，界面无响应，只能强制退出。会发生在已有助教会话映射存在时；新构建首次打开课程（尚无映射）时可正常打开，首次发送创建会话后开始卡死，支持该归因。

## 根因（插件侧，不是 DSH 宿主普遍故障）

1. `useTutorSession` 在**打开课程**时自动 `retain` + `bindingSource` 已有助教会话，过早进入真实会话 hooks 渲染。
2. 自定义 `TutorBoundReader` 用内联 `subscribe/getSnapshot` 重建 DSH 的 `useChat/useInput`，每次渲染都重新订阅；没有采用 DSH `bindSnapshotSelector` 的“每个 observable 只捕获一次稳定 subscribe/getSnapshot”语义。真实 DSH conversation target 的订阅带激活副作用，反复订阅/激活将 React 推入更新循环。
3. 新创建会话 `retain` 会异步 open；旧实现只检查 `inputActions` 存在就提交，没有等待 `reference.ready` 与输入 `phase=plain`，导致首次真实发送创建了空会话却未成功提交（M1.3 真实验收失败同源）。这也解释了自动化假 hooks 未复现、真实环境才卡死。

## 修复

- **不再在打开课程/切章/展开前自动 attach**：只有打开助教抽屉（`onTutorOpenChange`）或实际发送时才恢复/绑定已有会话；普通浏览路径不触碰真实 conversation target。
- **稳定 hooks**：`makeSelectorHook` 对每个真实 chat/input observable 捕获一次稳定 `subscribe/getSnapshot`，仅在 source 变化时重新建立，行为对齐 DSH `bindSnapshotSelector`；顶层 binding source 同样稳定。
- **等待真实就绪**：`SessionReference` 增加 `ready`；attach 先等 `reference.ready`（超时 6s），再等 chat/input/inputActions 就绪且 input phase 为 `plain`（超时 8s）。`phase!=='plain'` 不暴露 actions、不抢发；超时/错误时释放引用并保留用户输入。
- 所有超时定时器清理；无新依赖、无宿主改动。

## 验证

- 自动化：`npm run check` **18 文件 / 106 测试通过**；新增回归测试：
  - 已存在映射时，仅打开课程不调用 retain、不订阅 chat；
  - 打开抽屉后仅 attach；进一步渲染/诊断加载不会重复订阅 chat（计数保持不变）；
  - 原有懒创建、并发、跨入口、跨课程、失效恢复、失败保留、取消归属等测试继续通过。
- 真实 Desktop（修复构建 `afec8da-dirty-5fa2a142`，Host/Client 一致）：重新启用插件 → 诊断显示新 Build ID → 打开存在已有 tutor 映射的第 1 课，页面 4 秒后正常显示且可交互，不再卡死。此前旧构建同路径会把 Renderer 推到约 60% CPU、1.8GB 内存。
- 自动化点击本次未能可靠触发抽屉开关，抽屉内真实绑定回归仍建议用户手动点一次确认；但这不再发生在打开课程路径。

## 备注

本次仅改变插件运行逻辑，未删除任何会话/草稿/正式课程；之前留下的空 tutor 会话仍在，用户可自行决定是否保留。旧 `m1.3-final-acceptance` 的真实发送失败/性能 null 结论由本次根因说明解释；仍需后续完成真实提问/Token 验收。

---

## 追加定位（真正复现“点 AI 助教必卡死”）

前一次修复只解决了“打开课程即 attach”，但真实点击“AI 助教”打开抽屉仍复现：Renderer 从约 20% CPU 瞬间升到 140%+，RSS 从约 580MB 涨到 3GB+，界面不响应。用户再次强制退出。

### 真正根因

`retain` 本身会更新 DSH 的 session 列表快照（该会话的 `retainedBy` 变化），而 `useTutorSession` 的恢复 effect 把 `known`（`list.byId`）列在依赖中：

`打开抽屉 → enabled=true → retain → session list 更新 → known 变化 → effect 重跑 → attach 再次 retain → 列表再更新 → …`

同时 `attach` 没有 in-flight 去重，所以上一次 attach 尚未完成又发起下一次 retain，快速放大引用、Promise、订阅与内存，最终 Renderer 主线程无限循环。自动化之前使用不会在 `retain` 时更新列表的假 sessions，因此未复现；真实 DSH 的列表更新才是触发条件。

### 最终修复

1. 恢复 effect **不再依赖 `known/byId`**，改为用 `knownRef.current` 读取最新列表，effect 只依赖 `enabled / courseId / profileKey / attach`。`retain` 导致的列表更新不会再重跑恢复逻辑。
2. `attach` 增加 in-flight 去重（按 courseId::sessionId），恢复 effect 与发送请求同时触发也只 retain 一次。
3. 保留上一修复：打开课程不 attach；打开抽屉或首次发送才 attach；稳定 chat/input 订阅闭包；等待 `reference.ready` + `phase=plain`。

### 自动化回归（能抓住此 bug）

`tests/client/tutor-session.test.tsx` 的假 sessions 现在会在 `retain()` 时更新 `byId.retainedBy` 并通知订阅（模拟真实 DSH）。新增断言：已有映射时打开抽屉后，等待 250ms，`retainCalls` 必须恰好为 1、chat 订阅不增加、不创建任何新会话。

- 用上一提交 `4f46874` 的旧 `LessonReader.tsx` 运行该测试：**失败**（退出码 1），确认能复现 retain 循环。
- 修复后运行：**通过**。
- `npm run check`：**18 文件 / 106 测试通过**，构建 `4f46874-dirty-ce37cb6d`。

### 真实 Desktop 最终复测

插件行重载到 `4f46874-dirty-ce37cb6d`（Host/Client Build ID 一致）→ 打开正式 Embedding 第 1 课（有既有 tutor 映射）→ 点击“AI 助教”：

- 抽屉正常出现「从一个问题开始」、输入框与发送按钮；
- Renderer CPU 连续采样约 **20%（与禁用插件后的空闲基线相当）**，RSS 稳定约 **760MB 不增长**（修复前同动作 140%+ / 3GB+）；
- 抽屉保持可交互，DSH 未卡死。

至此“打开课程”和“点击 AI 助教打开抽屉”两条真实路径均已验证不再卡死。真实发送/回答仍需另行补验；本次未再修改或删除正式课程、历史会话。
