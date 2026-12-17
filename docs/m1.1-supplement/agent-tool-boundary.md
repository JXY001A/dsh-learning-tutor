# 课程作者 Agent 工具权限边界（M1.1 补充实测）

日期：2026-12-17 · DSH 0.3.0-rc.3 desktop · 结论：**未实施额外隔离，残余风险仍需在社区发布前处理。**

## 当前实际状态（可调用范围）

`request/header` 中，Course Author preset 的实际工具列表（2026-12-17 实测，v2 恢复后仍相同）包含：

```text
ask_user_question, course_claim_first_lesson, course_create_draft, course_get_draft,
course_save_outline, course_write_first_lesson, cua_run_code, enter_worktree, exit_worktree,
load_workspace_dependencies, session_event_read, session_event_search, session_event_trace,
session_search, session_trace, skill, web_fetch, web_search
```

这些工具被 DSH 在模型请求中声明；本轮没有写 call guard，也没有把它们从 preset 移除。其中 `cua_run_code` 提供电脑/文件操作能力，`load_workspace_dependencies` 能加载本地依赖，session 查询工具能检索当前工作区的历史会话。它们在课程作者 preset 中仍是实际可调用的（本轮没有实际调用它们以避免副作用）。

Host 层的 owner 校验、revision 校验、当前 requestId/attempt 校验和路径校验只保护 `course_*` 写入，不限制这些全局工具。不能把提示词中的“只使用 course_*”当作权限隔离。

## 尝试过的限制与宿主反馈

尝试在我们自己的课程作者 preset 子插件里调用 DSH 的 scoped `ctx.tools.restrict({ allow: [5 个 course_* 工具] })`。重新加载后，`ctx.agentPresets.list()` 把这个 preset 标为 broken，UI 的预设菜单也不再显示「课程作者」。

实际错误（来自 agentPresets.list）：

```text
course-author-tool-policy (dsh-learning-tutor/preset-policy): tools.restrict() names unknown inherited tools "course_create_draft", "course_get_draft", "course_save_outline", "course_claim_first_lesson", "course_write_first_lesson"; known inherited tools: enter_worktree, exit_worktree, load_workspace_dependencies, session_event_read, session_event_search, session_event_trace, session_search, session_trace, team_task_create, team_task_get, team_task_list, team_task_update
```

结论：在 DSH 0.3.0-rc.3 当前 agent-preset 组合方式下，`tools.restrict` 的 allow 列表不接受这 5 个并非“inherited”继承项的 `course_*` 工具；这不等于全局 `ctx.tools.restrict` 的所有用法都不可行，但至少这条最小方案不安全。我们已移除该试验插件和 preset 配置，不把失败尝试留在最终代码里。普通主会话未做任何全局工具禁用（实测标准主会话可用 47 个工具）。

## 建议 / 剩余风险

- 社区发布前必须解决或明确披露：课程作者 preset 仍可调用 `cua_run_code`、工作区依赖加载和会话查询。仅靠提示词约束不足以称为权限边界。
- 可行的后续方向：等 DSH 提供 preset 级工具声明/白名单接口，或在 agent 作用域注册工具而不让其成为 inherited；在此之前如要收紧，必须做真实 host 测试。
- 普通主会话能力不受本次试验影响（最终 build 已撤回所有政策插件）；最终 preset 菜单能看到「课程作者」。
