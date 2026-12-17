> **后续更新：** 本目录是上一轮施工完成时的待真实验收占位归档。真实三课生成、指标、截图与课程已导出到兄弟目录 `m1.2-real-acceptance/`；本目录保留历史状态，不再代表当前验收结果。

# M1.2 实施与验收报告

> 分支：`feat/m1-course-generation`（基于已合并 M1.1 的本地 `main`）
> 代码提交：`a4c43e1`（多课生成与保存基础）、`b97ccb7`（风格约定、停止/恢复、有限重试、质量检查与观测）
> **验收状态：自动化工程验证通过；真实 DSH Desktop 的 M1.2 多课模型生成、真实质量报告、Token 指标、UI 截图与真实课程导出尚未完成。**

## 0. 结论摘要

- 已完成并提交完整的 M1.2 **代码能力**：首课预览后逐课生成剩余课程、跨课 handoff 选取、自然语言教学风格约定、逐课状态、停止/恢复、Host 强制有限重试、只读 G0–G4 质量检查、完整草稿预览、owner-only 严格复验与原子保存到 `courses/`。
- `npm run check` 实际通过：类型检查、ESLint、**16 个测试文件 / 92 个测试**、Host 与 Vite Client 构建、包产物检查。
- **没有把自动化 fixture 或 Mock 当作真实课程。** 本轮未在真实 DSH 会话中让真实模型生成一门完整课程，因此 `generated-course/`、`handoffs/`、`screenshots/` 没有伪造内容；`generation-metrics.json` 与 `quality-report.json` 明确标记为等待真实运行。
- 阻塞真实验收的原因见 §10/§11：本轮在一个正在运行的 DSH Desktop 会话内施工，任务要求不得为验证而中断当前正式会话；M1.2 需要重新加载新 Host 代码并在真实会话中驱动多轮模型生成与 owner 点击，不能由测试请求或伪造确认替代。

## 1. 实际实现的课程生成流程

```text
普通主会话 / 课程作者会话提出学习目标
  → course_create_draft → course_save_outline
  → owner UI「确认大纲」POST /author/confirm
  → generating_first_lesson → course_claim_first_lesson → course_write_first_lesson
  → first_lesson_review（Reader 可预览第一课）
       ├─ owner 用自然语言「调整教学方式」POST /author/style：只更新课程级 styleNotes
       ├─ owner「生成剩余课程」POST /author/generate-remaining
       │      → generating_remaining
       │      → 每课：course_claim_next_lesson → course_write_next_lesson → Host 校验 → 原子落盘
       │      → 详情：下一课只返回当前大纲、目标、styleNotes、直接依赖+上一课 handoff
       │      → 失败：needs_retry；Host 限制首次+最多2次自动修复重提；超限 retry-limit-reached
       │      → owner「停止生成」：paused，旧 request/attempt 全部失效，已完成课时保留
       │      → 「继续生成」或「新建会话继续」：只从下一节未完成课续跑
       └─ 全部课时 validated → course_review
              → course_validate_draft（只读 G0–G4）
              → 完整草稿预览 preview-<draftId>
              → owner「保存到学习库」POST /author/publish {confirm:true}
              → 落盘前逐课重读+严格校验 → staging → loadLibraryCourse(strict) → 原子 rename courses/<id>/
              → published：正式课程进入学习库，Reader 可读、看代码、划选问助教
```

Agent 工具共 8 个：`course_create_draft`、`course_get_draft`、`course_save_outline`、`course_claim_first_lesson`、`course_write_first_lesson`、`course_claim_next_lesson`、`course_write_next_lesson`、`course_validate_draft`。没有 confirm / continue / rebind / stop / style / publish 工具。

## 2. 实际采用的上下文控制方案

**已实现（Host 可控）**

- 每次 `course_claim_next_lesson` 只返回：已确认的 outline、当前唯一授权课时、revision、attemptId、课程级 `styleNotes`、相关 `handoffs`。不返回任何已完成课的完整 Markdown、全部历史工具响应或网页正文。
- `handoffs` 选择策略：当前课的 `dependsOn` 直接依赖课 + 紧邻上一课（去重），不是全部历史 Handoff。
- 续作提示只带 draftId、revision、requestId、进度、风格约定与流程指令，不重复整份大纲正文。
- `course_validate_draft` 只返回结构化问题/摘要，不重复返回讲义正文。
- 首课内容与后续课分开：后续 claim 永不让模型重写第一课；已完成课时不会再次进入生成目标。
- owner 可显式「新建会话继续」，Host 创建新的 course-author 会话，从草稿 ledger 恢复，不继承旧会话 transcript。

**未实现 / 不能由本插件控制（重要限制）**

- 默认仍沿用 M1.1 的**绑定会话** `sessionController.prompt` 续跑。DSH 自身会把历史消息、固定系统提示、工具定义和历史工具响应保留在该会话 transcript 中；插件无法裁剪或重置宿主模型上下文。
- 因此 Host 返回的增量上下文虽小，同一会话中第 2、3 课的模型实际输入仍可能随历史增长；`handoff` 小不等于 `totalTokens` 小。
- 本轮没有实现「普通主会话自动切换到专用 worker 会话生成剩余课」或每课自动新建隔离上下文；只有用户主动 rebind 的干净会话路径。也没有真实多课日志可用于量化增长。
- Token、模型名、模型调用次数、工具调用次数、网页检索次数无法从 DSH 0.3.0-rc.3 工具上下文取得；Host 只记录能观察的字节数、尝试次数、claim→save 耗时，其余字段保持 `null`，未估算、未编造。

## 3. 关键模块、工具与接口变化

- [src/host/author.ts](../src/host/author.ts)：草稿 ledger 扩展（`styleNotes`、`lessonFailures`、`lessonStartedAt`、`metrics.lessonMetrics`），M1.1 旧草稿读取时自动补默认值；剩余课 claim/write、有限重试、风格、停止/继续/重绑、发布、`inspectDraftQuality`。
- [src/host/course-author.ts](../src/host/course-author.ts)：8 个工具注册与紧凑返回；新增 `course_validate_draft`。
- [src/host/index.ts](../src/host/index.ts)：新增 owner-only `POST /author/generate-remaining`、`/author/style`、`/author/stop`、`/author/publish`；`/author/continue`、`/author/rebind` 泛化到两个阶段。
- [src/shared/types.ts](../src/shared/types.ts)、[src/shared/constants.ts](../src/shared/constants.ts)：状态 `generating_remaining`、`course_review`、`paused`、`published`；逐课状态、风格、发布、遥测类型与路由常量；prompt version `course-author-m1.2-v3`。
- [src/client/components/AuthorDrafts.tsx](../src/client/components/AuthorDrafts.tsx)、[src/client/lib/lessons.ts](../src/client/lib/lessons.ts)、字典与样式：逐课真实状态标签、进度文案、停止、自然语言风格表单、预览、保存、质量/耗时提示。
- Skill：[skills/course-author/SKILL.md](../skills/course-author/SKILL.md) 升级为 M1.2 v3；历史 v2 仍保留在 `docs/m1.1-supplement/prompt-versions/v2/`。preset 文案同步。

## 4. Skill v3 的主要优化

- 在 v2 渐进升级，不重写已验证的教学原则；明确「确认大纲只写第一课；只有用户要求继续才写剩余课」。
- 区分目标理解/大纲、首课生成、后续课生成、单课自检、全课程只读质量检查与停止边界。
- 后续课先读 `handoffs`：复用函数签名、变量名、文件名和约定；更换示例矩阵/维度必须解释原因，不把查表玩具向量当作真实语义关系证据。
- 新增课程级 `styleNotes` 使用规则：优先调整讲解密度、直观性、注释量、节奏与案例；不得改变已确认目标、范围、顺序。
- 明确 Host 重试预算：首次 + 最多 2 次自动修复；`retry-limit-reached`、权限、revision、旧 request/attempt、用户停止均不得绕过或循环重试。
- 明确证据边界：不执行生成代码；静态通过不等于已运行/已审校；结束时最多调用一次 `course_validate_draft`，不循环消耗上下文。
- 可视化优先 Markdown 表格、文本流程、对比清单与代码，不依赖尚未实现的 Mermaid 渲染。

## 5. 多课状态机与异常恢复

- 状态：`outline_draft → outline_confirmed → generating_first_lesson → first_lesson_review → generating_remaining → course_review → published`；失败 `needs_retry`，用户停止 `paused`，大纲修改 `needs_revision`，旧请求/旧 attempt 一律拒绝。
- 逐课状态由 Host ledger 推导：`pending / generating / validated / failed`，不使用模拟百分比。UI 草稿大纲中每课显示真实状态；生成中文案为「正在生成第 active/total 课（已完成 done 课）」。
- 同一草稿只有一个 active generation；重复点击 generate/continue 不会重复排队；claim 同 requestId 幂等。
- 每课先写草稿目录内临时目录，成功后原子替换目标课目录；失败不破坏已保存课时。
- 用户停止：清空 continuation/generation，状态 paused；迟到 claim 得到 `request-stale`，迟到 write 得到 `attempt-stale`；已完成课时保留，continue 从下一节恢复。注意 Host 只能拒绝迟到工具结果，不能撤回已送入 DSH 的模型调用。
- 有限重试：每课按 lessonId 记录无效提交次数；首次失败 + 最多两次自动修复重提交；达到上限后继续提交返回 `retry-limit-reached`。只有 owner 显式继续/重试才重置自动修复预算，成功提交清除该课失败计数。
- 原会话删除/失效沿用 rebind：新建 course-author 会话，不改 revision/确认/已完成课时，旧请求失效。
- 插件重载恢复的是 `draft.json` 真实状态；从未完成课继续。长时间无新活动时 UI 明确提示可继续等待/继续生成/新建会话，不自动删除任务或重复调用模型。

## 6. 跨课 Handoff 使用方式

- 复用 M1.1 结构：`taught / terms / functions / variables / exampleFiles / exercises / reusableForNext / nextPrerequisites` 及可选 `exampleLimitations / continuityNotes / notYetTaught`。
- 每课写入独立 `lessons/<id>/handoff.json`；claim 下一课时 Host 读取直接依赖与上一课的 handoff 返回给 Agent。
- 校验：handoff.lessonId/title 必须匹配当前课；`exampleFiles` 必须对应当前实际提交的 examples；引用示例文件必须真实写入；G3 检查已完成依赖顺序与 handoff 存在性。
- 局限：自动检查只能证明结构、依赖顺序、文件存在与接口名的一致性线索；函数签名语义、知识断层、最终成果覆盖仍需真实外部审校，本轮未执行。

## 7. 完整课程质量校验结果

- 确定性检查（G0–G4）已实现并通过单元/集成测试（合成 fixture）：结构安全、教学完整性最低项、静态技术声明、依赖/handoff 连续性、全部完成与当前 revision 的保存就绪度；保存前再次严格加载 staging Course Pack。
- G2 会把正文中「已实际运行通过 / 已测试通过」等无 Host 证据的声明标为问题；但不会自动验证事实或运行 Python。不存在独立模型审核 Agent。
- **真实 Embedding 三课课程的质量结论：未取得。** 没有真实模型生成产物，故不提供看似真实的 `quality-report.json`；导出文件状态为 `pending_real_host_run`，各维度 `passed:null`。可参考 `generation-metrics.json` 中的自动化证据范围说明。

## 8. 正式保存到学习库的验证结果

自动化集成测试（合成 3 课 fixture）已验证：

- 全部完成前发布被拒绝；草稿在 `.drafts/` 时 `courses/` 为空；`course_review` 可只读预览全部已生成课时。
- owner 明确 `confirm:true` 后：重新读取并严格校验每课 README/示例/handoff；构造 Course Pack v1；staging 严格加载；原子写入 `courses/<slug>/`；正式课程 3 课可经 M0 loader 与 `readLibraryWithDrafts` 读取。
- 篡改已生成 README 后发布返回 422，草稿保持 `course_review`，`courses/` 无新课程；错 revision 拒绝；非 owner 403；缺 confirm 400。
- 同名 slug 已存在时分配 `-2`，旧课程内容不被覆盖；对同一 published revision 重复保存幂等。
- 正式包只包含课程清单、讲义、示例及必要 provenance；不包含 sessionId/requestId/attemptId、handoff 草稿文件、运行日志或用户聊天/学习背景。handoff 留在草稿。
- 成功发布后状态 `published`，库刷新出现正式课程；真实 DSH Desktop 上的点击保存与 Reader 阅读尚未验证。

## 9. 实际 Token 与生成耗时统计

- **真实多课模型运行：0 次；真实 Token 数据：未取得。** 没有为凑对照数据重复生成课程，也未编造数值。
- Host 观测已落盘到 `metrics.lessonMetrics`：每课 Markdown 字节、handoff 字节、示例文件列表与字节、自动重试次数、startedAt/completedAt、claim→save 耗时毫秒；`metrics.firstLessonGenerateMs`、`fullCourseGenerateMs` 记录阶段耗时。合成测试验证字段存在且非空，但那些是测试 fixture 数字，不是真实性能指标，未作为验收成本导出。
- `model / inputTokens / outputTokens / cacheReadTokens / cacheWriteTokens / modelCalls / toolCalls / webFetches` 均为 `null`，原因：DSH 0.3.0-rc.3 工具上下文不暴露；需真实运行后从宿主会话日志归档才可获得。

## 10. 自动化测试与真实 DSH 宿主验证

**实际运行：`npm run check` 通过。**

- typecheck：Client/Host/Node 三套 tsconfig；
- lint：ESLint；
- tests：16 文件 / 92 测试全部通过；
- build：Host tsc、Vite Client（约 2.34 MB）成功；
- check:package：manifest、patch、locale、icon、client 产物通过。

新增/扩展覆盖：M1.2 顺序生成、无效提交隔离、旧 request/attempt、重试/重绑续作、保存篡改/冲突/幂等、隔离旧草稿字段迁移；Host 有限重试预算与手动重置；风格反馈归一化、幂等、revision 不变、提示注入；停止/暂停/迟到拒绝/恢复；G0–G4 质量、虚假运行声明拦截、逐课遥测；owner-only style/stop/generate/publish 路由；真实渲染草稿卡的风格表单、停止按钮、逐课状态与保存流程。所有模型输出均为测试 fixture，不冒充真实模型运行。

**真实宿主：**

- M1.1 的既有真实 Desktop 证据保留在其报告；本轮未重新验证 M1.1 重启/忙碌/恢复。
- M1.2 真实 DSH Desktop 验收未执行。当前 DSH 进程仍运行施工前的插件 Host；本轮构建了 `dist/`，但未重启或重新启用正式 profile 的插件行，以免中断当前正式会话。没有伪造 owner HTTP 请求，没有写入真实 `~/.dsh` 学习库数据，没有调用真实模型额度生成课程。

## 11. 实际 UI 截图

未取得 M1.2 真实 DSH UI 截图。`m1.2-acceptance/screenshots/` 中只有说明，不含伪造图。真实验收需在重新加载插件后截取：首课预览卡（阅读第一课/调整教学方式/生成剩余课程）、逐课状态与停止、完整草稿质量摘要与保存、正式学习库课程、Reader 三课讲义/参考代码/划选问教。

## 12. 已知限制和未完成事项

1. **真实多课生成与验收未完成**（最高优先级后置项）；没有真实完整课程 Markdown、真实 handoff、真实质量报告与真实性能数据。
2. 同一绑定会话的 DSH transcript 无法由插件隔离；默认路径的上下文随历史增长，未量化。显式 rebind 可换干净会话，但不是自动 worker 隔离。
3. 教学风格反馈只固化约定并影响之后生成的课，不自动重写首课；如需按新风格重写首课，当前需重新确认并重新生成草稿。
4. 「停止」只使 Host ledger 拒绝迟到提交，不能取消 DSH 已排队/进行中的模型流。
5. 未实现自动执行代码、独立模型审校、Mermaid 渲染、后台队列、学习画像/进度、单课重生成/发布后编辑、版本树、ZIP 导入、M2 首页向导；preset 全局工具残余权限仍按独立安全专项跟踪，解决前不得对外发布/试用。
6. 旧草稿兼容只通过代码规范化与自动化合成旧版字段测试；真实旧 Embedding 草稿 `draft-55a22c8abd5b` 的继续生成未在真实 Host 上操作验证。

## 13. Git 提交记录（本地）

- `main`：`8bf4e31` 包含 M1.1 合并（`05325ed`）与脱敏补充提交（个人路径、真实会话 UUID 已在当前树替换为占位符；未发现凭据/私钥；历史旧对象未重写）。
- `feat/m1-course-generation`：`a4c43e1` 多课生成/保存基础；`b97ccb7` 风格、停止、重试上限、质量与遥测；随后提交本报告与验收占位材料。
- 未推送远程、未打 tag、未合并 M1.2 到 main、未正式发布。

## 真实验收待办（非阻塞开发，阻塞宣称验收通过）

1. 在**允许重启/重新启用插件的隔离或已授权环境**重新加载新 Host 与 Client。
2. 复用已有合法 Embedding 首课草稿或重新生成；真实模型按 Skill v3 完成第 2、3 课，记录每课工具序列、耗时与会话日志 Token。
3. 真实 owner 点击生成剩余课/调整风格/停止或恢复/保存；不得用伪造 HTTP 绕过确认。
4. 导出真实 `generated-course/` 全部 Markdown 与示例代码、`handoffs/`、`quality-report.json`（运行真实 `inspectDraftQuality`）、`generation-metrics.json`（从真实会话日志补齐可用字段）、真实脱敏 UI 截图，再做外部教学质量审校与 M1.2 最终验收。
