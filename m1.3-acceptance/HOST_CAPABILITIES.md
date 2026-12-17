# DSH 0.3.0-rc.3 宿主能力调研（M1.3）

来源：解包只读检查 `/Applications/DeepSeek Harness.app/.../app.asar` 内 `@deepseek-ai/dsh-api-session-controller` v0.3.0-rc.3 的 `src/index.ts`、`src/commands.ts`、`src/types.ts`、`src/client/sessions/service.ts`、README。未修改宿主源码。

| 能力 | 真实宿主支持 | 证据/语义 | 本插件采用 |
| --- | --- | --- | --- |
| 独立普通会话创建 | 支持 | Host `ctx.sessionController.create({agentPreset?,cwd?,workspaceId?,sessionId?})`；Client `ctx.sessions.create(opts)` 发布 catalog row 并返回 sessionId，依赖实例 this | Client 首次打开某课程时调用 `api.sessions.create({agentPreset:'learning-tutor'})`；已修复必须作为方法调用 |
| 指定 preset/persona | 支持 | Client 服务按 agentPreset 创建；preset 由 cordis patch 注册 | 新增 `preset-learning-tutor`（id learning-tutor），仅 persona/time-context/compaction；真实重载后 UI 新会话预设菜单已出现「学习助教」 |
| 独立会话 prompt/消息 | 支持 | Host prompt({sessionId,requestId,mode,content}, signal)，signal 只取消 admission 前调用，不取消已接受 turn | 通过 Client `sessions.retain(id,{facets:{conversation:true}})` → `uiSession.bindingSource` 取得真实 chat/input/inputActions，沿用现有 drawer/流式 |
| 流式响应 | 支持 | Client binding chat hooks；Host follow(assistantStream:true) 可订阅 live chunks | 复用 Client binding hooks，不改 DSH UI；未另建 SSE 转发 |
| 会话可见性控制 | 未发现插件可用的隐藏/侧栏隐藏 API | create 产生普通 catalog row；fork origin side 是子会话分类，非任意隐藏开关 | 每门课程懒创建**一个**可见专用 conversation，不每问新建；不修改 sidebar |
| 工具/权限限制 | 部分 | preset plugins 可决定装配；但 DSH 全局共享工具仍可能出现在 request/header tools。Remote 非 owner 另有 access policy | learning-tutor 只装最小插件；真实工具表未成功取证；残余共享工具仍列限制 |
| 会话删除/归档 | 未作为插件稳定 API 用于本轮 | 文档有 archived gate，Client Service 有 dispose/retention；无简单 deleteTutorSession 合同保证 | 不自动删除；仅释放客户端 retain，不删除用户可见会话/课程 |
| 活跃 turn 取消 | **支持** | Host `ctx.sessionController.cancel({sessionId})` 对 live ordinary Agent 调 `agent.cancel({kind:'user'},{keepInbox:true})`；非 attached 抛 session/not-found；返回 accepted 仅是取消请求已被接纳 | 仅在草稿 ledger `pluginOwnedSession===true`（由本插件 rebind create 的专用 course-author 会话）时调用；共享/外部主会话绝不 cancel，只 pause 并显示“当前模型请求可能仍在完成” |
| 取消精确到某个模型请求/队列单项 | 不支持稳定 capacity | cancel 以 sessionId 为粒度，作用于该 live Agent 当前 turn；prompt requestId 回执是接纳回执；未发现 cancel({requestId}) | 不按 requestId 取消；保留旧 requestId/attemptId 拒绝迟到写入。取消插件独占会话仍可能结束该会话当前插件 turn，故不用于共享主会话 |
| 替换/恢复会话 | 支持 | create 新会话 + 旧 ledger；M1.1 rebind 已使用 |  tutor mapping 失效时按列表缺失重建新学习助教会话；本轮自动化仅覆盖首次创建/映射/读取隔离 thread，真实失效恢复未验证 |
| Client 热更新 | 受限 | 重新启用插件行可更新 Host/preset；运行中的正式 Desktop renderer 可能继续使用已缓存旧 Client bundle；本轮系统级刷新审批超时后无法强制刷新 | 施工后需完整重启/刷新或获授权的系统输入；不能把旧 Client 运行结果当作新代码验收 |

## 对助教分离的最小可行结论

DSH 的 Client session service 本身已提供“新独立会话 + 真实 chat/input hooks”的充分能力，无需新模型 API、Host SSE 或自建 Agent。最小方案是每课程懒创建一个 `learning-tutor` 普通会话，保留其 binding hooks，并把现有 drawer 的输入动作指向该 binding；主会话完全不被 retain/写入。限制：普通 catalog row 可见，无隐藏 API；不是 Host 端强制记忆隔离，只是独立 DSH 会话的系统/工具/历史上下文与独立 transcript；该结论部分来自源码与自动化测试，真实浏览器/Desktop运行仍待验证。
