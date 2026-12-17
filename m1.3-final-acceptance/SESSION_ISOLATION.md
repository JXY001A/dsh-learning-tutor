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

## 真实成功验收（最终构建 `4f46874-dirty-ce37cb6d`）

1. **构建一致**：真实 Desktop 构建诊断显示 Host/Client Build ID 均为 `4f46874-dirty-ce37cb6d`、Protocol `m1.3-final-1` 一致（截图01）。
2. **按需创建**：最终修复后，打开课程不 attach；打开空抽屉不再触发 retain 循环。desktop profile 会话日志数在浏览、打开课程、展开空抽屉阶段保持 34；首次真实引用提问动作后为 35 并出现新独立会话（仅初始配置），随后真实问题成功写入该会话。5 个真实 turn 全在同一会话日志 T1，未为每个问题新建。
3. **独立闭环真实通过**：T1 内 user/message 仅来自学习助教输入；5 个 assistant/message usage 连续（首次 input 11,152 / cacheRead 0，后续 cacheRead 12,032→16,128 递增），证明使用独立会话的上下文与历史，不继承作者主会话。首次请求 cacheWrite=0、cacheRead=0，输入文本只含当前局部资料。
4. **全宽 ⇄ 右栏真实统一**：右栏打开同一正式课程时恢复出 turn1–3 的既有学习对话（截图05/03/04）；随后全宽入口打开同一课程第2课继续提问，turn4/5 继续写入同一 T1（对同一日志 turn/usage 序列、cacheRead 递增）。说明两入口复用同一 profile+courseId 映射、同一会话、同一上下文/发送路径，未产生第二个 tutor 会话。
5. **同课程跨课时共享**：Turn1–3 属于第1课，Turn4–5 切到第2课，仍复用同一课程级 tutor 会话，符合“每门课程一个学习会话”。不同课程的真实隔离未验证（正式库仅一门已存课程，任务不新生成课程）；自动化覆盖两门课程独立会话/映射/返回恢复。
6. **没有删除任何会话/草稿/正式课程**；仅本轮新建的独立 tutor 会话 T1 保留了五轮真实学习对话。

## 事实边界

- 5 轮真实问答、首次 token/延迟/上下文、连续追问、代码上下文、双入口历史恢复已真实验证（数据见 metrics-before-after.json；上下文原文见 CONTEXT_EXAMPLES.md）。
- 仍未真实验证：真实第二门课程的会话隔离、跨 profile/workspace、真实删除旧 session 后重建、真实插件重载后的失效恢复（本轮重载后恢复既有历史是通过的，但未真正删除会话）、真实取消/停止、真实创建/发送失败 UI 恢复、深色/浅色主题独立截图。它们不得写成已通过；部分延后到社区发布前补测。
- bug 根因/修复见 INCIDENT_FREEZE.md：早期版本在打开课程时自动 attach，随后在打开抽屉时因恢复 effect 依赖 retain 会改变的 session 列表导致 retain 无限循环；最终用稳定订阅闭包、按需 attach、等待 ready/phase及移除列表依赖+in-flight 去重修复，真实点 AI 助教不再卡死。
