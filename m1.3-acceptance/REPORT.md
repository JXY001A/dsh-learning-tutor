# M1.3 实施与验收报告（上下文、效率、质量）

> 分支 `feat/m1.3-generation-efficiency`，基于已快进合并 M1.2 的本地 main `5115cee`。
> **状态：代码/自动化已验证（npm run check：17 文件/94 测试通过）；真实 M1.3 助教性能验收未完成。不得宣称已达到 <30k 或 -70% 目标。**

## 1. 对八个问题的直接回答

1. **作者与助教是否真正实现上下文分离？** 源码/自动化测试已实现每课程独立 `learning-tutor` DSH 会话绑定，不再使用主会话/课程作者 hooks；真实运行时预设已注册并可见，但运行中的正式 Desktop renderer 未确认加载最终修复后的 Client，因此**真实隔离尚未验证**。已实测诊断出首个 Client 版本 `api.sessions.create` 丢失 this 的错误并修复为方法调用；后续强制刷新系统输入审批超时，不能把旧缓存运行当新代码结果。
2. **首次提问上下文从多少降到多少？** 基线真实 131,469 tokens（141 input + 131,328 cacheRead）。M1.3 真实新值 **未取得（null）**；未估算、未伪造。理论上新会话不继承131k历史，目标有可能达到但无数据不下结论。
3. **连续追问是否保持教学上下文？** 设计为同课程复用同一 session id；自动化测试验证首次创建映射与读取隔离线程，真实连续追问未验证。
4. **课程生成成本是否实际改善？** 未测得真实改善。仅完成 Skill v4 提示词低风险优化（自检、紧凑handoff、短回复），未真实重生成课程、未改 Host 返回结构；M1.2 基线仍 853,260 normal /301,355 stop实验/1,287,156全会话。
5. **停止生成是否真正取消模型请求？** Host 源码确认 `sessionController.cancel({sessionId})` 存在且按活跃 turn 取消；已仅在插件 rebind 创建的专属会话上接入，共享/外部会话仍只 pause 并明确当前请求可能仍在完成。自动化覆盖取消成功、拒绝回退、共享不 cancel；**真实取消 M1.3 未验证**（不擅自重生成整门课消耗额度）。
6. **Skill v4 优化了哪些教学问题？** 针对 M1.2 余弦距离方向口诀错误，加入内联教学一致性自检7类（公式与自然语言同向、数值边界、代码讲义一致、练习答案、跨课接口/前置、不夸大人工数据、环境步骤），并明确正确口诀；保留Host强制重试与G0–G4。真实 v4 生成质量未验证但代码/提示词已落地。
7. **DSH 宿主限制？** 见 HOST_CAPABILITIES：有 create/preset/Client hooks/stream/cancel(sessionId)；无插件隐藏会话 API、无按requestId精确取消的稳定公开API、preset仍可能带全局共享工具、Client bundle在运行中Desktop可能缓存旧版本。
8. **是否具备进入 M2 的条件？** **否。** M1.3 核心性能目标尚无真实数据，隔离助教真实链路未完成验收；应先完整重启/刷新到最终构建并补做受控真实提问实验。

## 2. 已实现

- **P1 助教上下文**：`LearningMainPage` 改为按选中课程懒创建/复用独立 `learning-tutor` 会话（localStorage每课程映射），通过真实 DSH ChatStore/InputStore/inputActions 绑定现有 TutorDrawer；空store引用稳定；失效映射重建；Tutor issue 可见错误。提示仅加课程标题/goal与当前课章节行号/选区，不注入全文/code/handoff/作者历史。右栏 slot 仍沿用原 session-scoped props，未迁移；主全宽入口为主要实现。
- **P1 生成优化**：Skill v4 紧凑 handoff/短回复与自检；未做A/B/C真实对照；A已有真实验证，B/C比较与推荐见 CONTEXT_STRATEGY。
- **P1 取消**：AuthorSessionController 增加 cancel 可选；StoredDraft pluginOwnedSession/lastStop；rebind 创建专属会话标 owned；stopDraftGeneration 仅 owned 调用 cancel，记录 accepted/error；View.stopInfo；UI区分“已请求取消…”与“已暂停…当前模型请求可能仍在完成”。未取消共享会话。路由原 request/attempt 失效不变。
- **P1 Skill v4**：promptVersion `course-author-m1.3-v4`，preset/course author未变；新增 learning-tutor preset。

## 3. 自动化验证

`npm run check` 最终通过：typecheck、ESLint、**17文件/94测试**、Host+Vite构建、package check。保留原92测试并新增：
- `tests/host/full-course.test.ts` M1.3 safe cancellation：外部/共享会话 cancel不调用且 fallback；插件owned会话 cancel调用一次 accepted；cancel抛错回退不宣称取消。
- `tests/client/tutor-session.test.tsx`：打开课程以 `{agentPreset:'learning-tutor'}` 只创建一次、retain source lessonTutor、localStorage映射、读取独立线程回答、卸载release。
- 原 M1.2 draft UI测试增加异步等待稳定性，无功能回归。
真实运行排查：预设菜单确认「学习助教」已加载；Client 首次诊断版出现 unbound create错误已修；最终源码已移除调试 DOM并重新build/check。未取得最终版真实成功回答与usage。

## 4. 未验证/未完成

- 真实新架构首次/连续/切章/切课/返回/失效/重载与主会话不受影响：未验证。
- 真实 M1.3 tutor tokens/耗时/回答质量：无数据（null）。
- 真实 v4 课程生成、真实 owned cancel、真实自动 worker：未验证/未实施。
- 运行中的正式 Desktop renderer 缓存旧 Client；系统输入刷新审批超时，未重启当前施工 DSH。需要后续在已授权环境完整重启/刷新后补验；不把诊断空「新会话」当作 tutor会话，不改已有正式课程。
- 右栏标签页仍可能使用原绑定；不宣称两入口均隔离。

## 5. Git

后续提交包含代码、测试与 m1.3-acceptance；分支不合并main、不推送、不打tag。归档 m1.3-acceptance.zip。脱敏：无 sessionId、凭据、个人路径、余额等；无伪造截图/指标。
