# M1.3 Final 学习助教会话隔离与双入口统一

## 实现结构

- **统一入口模块**：\`src/client/components/LessonReader.tsx\` 的 \`useTutorSession\` / \`TutorWorkspace\` / \`TutorBoundReader\`。\`LearningMainPage\`（全宽）与 \`LearningTutorTab\`（右侧 sidebar slot）只是同一 \`TutorWorkspace\` 的薄包装。
- **右侧 slot**：\`src/client/apply.tsx\` 注入真实 \`sidebarCtx.sessions\` 与 \`uiSession\` 给 \`LearningTutorTab\`。若宿主依赖不存在，显示明确错误且不发往主会话；不 fallback 到 slot 传入的主会话 inputActions/chat。
- **DSH 原生会话**：创建使用 \`api.sessions.create({agentPreset:'learning-tutor'})\`（方法调用，保留 this）；读取使用 \`retain(sessionId,{source:'lessonTutor',facets:{conversation:true}})\` + \`api.uiSession.bindingSource(reference)\`；回答流、输入、复制/定位仍复用 DSH native binding hooks 与现有抽屉。
- **preset**：\`learning-tutor\` 仅 persona + time-context + compaction，不读写 course-author 工作区资料/转录。未改 DSH 宿主源码。

## 创建时机

- 打开学习库、打开课程、切换章节、切换讲义/代码/分屏、选字、打开空抽屉：**不调用 create、不 retain 需创建的会话**。
- 仅第一次真实发送（划选「问助教」或抽屉 Send）调用 \`requestActions()\` → 先校验问题/选区 → 懒创建一次 → attach → 注入提示并 submit。
- 已有合法 v2 映射时，打开课程仅 attach 现有会话恢复历史，不创建；映射缺失/失效才在首次发送时创建替代会话。
- 创建期间 \`tutorSending=true\` 显示「正在准备专属学习助教，问题与引用已保留…」，发送按钮禁用，\`submitLock\` 防重复点击；跨入口模块级 \`inFlightCreations\` 按 profile+course 去重。
- 创建/绑定失败：\`sendAsk\` 的异步分支只在 insertQuote+submit 成功后清空 \`aiInput\`/设置 \`aiQuote\`；失败保留原输入和引用，显示错误，可重试。创建中切换课程：\`activeCourseRef\` 阻止 attach/dispatch，不把 A 的问题送到 B；已建 A 映射保留。\`openLesson\` 本身会清空跨课草稿，这是原有逐课草稿语义（自动化覆盖确认没有跨课发送）。
- 会话命名：create 后若宿主 Client \`sessions.rename\` 存在，尽力调用「学习助教 · 课程名」；失败不影响映射。真实创建未确认命名结果。

## 映射与隔离边界

localStorage key \`dsh.learning-tutor.tutorSessions.v2\`，结构 \`{version:2,sessions:{"<profileKey>::<courseId>":{sessionId}}}\`。

- \`profileKey\` 来自认证 Host 诊断：SHA-256(profile 名 + profile home) 的前 12 hex，不暴露真实路径/凭据。不同 profile 映射隔离。
- \`courseId\` 是课程稳定 ID（正式课程或 preview draft ID），不按标题匹配，避免同名草稿串话。
- 条目校验 key/sessionId 格式；旧 v1 键不读取，避免沿用上轮过早创建/可能错误的映射。
- 宿主默认 session workspace 边界由 DSH 当前 profile/workspace 决定；两个入口使用同一 profile 和 Client session service，因此同一课程复用同一会话。未额外加入任意 browser tab/窗口维度；同 profile 同课程的多窗口预期共享学习对话。
- 失效恢复：列表已加载且映射 sessionId 不在列表（非刚创建），打开时删除旧映射；若没有列表或 attach 超时，首次发送尝试 attach，失败则 forget 并替换。删除/替换是映射和新建，不删除任何用户会话。
- 不自动删除任何 DSH 会话；仅 unmount/switch 时 release binding（保留会话与转录）。

## 真实运行核对（截至本轮结束）

1. **新构建生效**：通过开发者工具关闭/重新聚焦及插件行重载后，真实 Desktop 出现「构建诊断」，Host/Client Build ID 均为 \`408f4b9-dirty-893d8b5e\`，协议一致（截图01）。
2. **延迟创建部分通过真实核对**：desktop profile 的 session 日志目录数量在浏览、打开第 1 课、展开空抽屉前/后均为 **34**（无新增），DOM/截图见 02、03；点击表格划选「问助教」后增至 **35**，出现一个全新的独立会话日志（仅初始配置，21:23:36，339 bytes）。这证明新会话不是开课/开抽屉创建，而是首次发送动作才创建。
3. **但首个问题未成功进入模型**：新会话日志没有 user/message、assistant/message 或 usage；界面未出现回答，后续 CUA 交互未能稳定重开/重载，未完成主会话/课程作者会话转录对照的真实成功回答。因此真实隔离结论只能是「创建时机已实测部分通过；独立闭环与回答隔离未验证」。
4. **真实跨入口**：代码路径与自动化通过（同映射、只 create 一次、同 actions），真实从全宽切右栏并继续提问未验证。
5. 没有新增真实课程作者 cron 或修改正式课程；本轮仅增加了一个尚未完成回答的独立空白/初始学习会话（35号）。未删除任何会话/草稿。

## 已知限制/待修

首次发送在真实 DSH 中创建会话成功但未完成 user prompt 注入/提交：自动化使用 fake\`InputActions\` 未能暴露该真实 binding 差异。需下一轮直接检查真实 \`bindingSource\` snapshot 的 \`props.inputActions\` / phase 时序以及 create 后 UI 被关闭的原因，或改为宿主持久化 create+prompt 的受控方式。阻塞 M2。
