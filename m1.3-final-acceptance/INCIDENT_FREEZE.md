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
