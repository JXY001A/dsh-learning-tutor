# M1.2 Real Acceptance — Prompt Assets (v3)

> 真实本轮使用的 promptVersion：`course-author-m1.2-v3`（正式课程 `embedding-numpy` 的 `course.json.provenance.promptVersion` 已核对）。本目录只导出产品对课程作者公开的 Skill 与 persona 摘要，不包含 DSH 宿主内部 system prompt、鉴权信息、私人会话或工具实现的内部系统消息。

## 1. 当前运行使用的 Skill

- 完整副本：[SKILL.md](SKILL.md)（来自仓库 `skills/course-author/SKILL.md`，运行时由 Host 以 `source:'runtime'` 注册为 `course-author`）。
- 历史版本保留：仓库 `docs/m1.1-supplement/prompt-versions/v1` 与 `v2` 未删除。本轮正式课程由 v3 生成，**没有复用 M1.1 的旧草稿作为本轮课程内容**；M1.1 旧 Embedding 草稿保留未改动，仅证明磁盘上仍存在。
- 本轮验收前修复的规则冲突：首课工作流不再写“修到通过即可”；所有课统一为“每课首次提交后最多自动修复并重新提交 2 次（最多 3 次提交）”。遇到 `retry-limit-reached`、用户停止、revision/request/attempt 冲突立即停止。Host 的 `MAX_AUTOFIX_RETRIES=2` 强制逻辑未改。
- 真实发生：大纲保存 1 次参数格式错误后模型自动修正；第一课首次提交因缺少明确学习者目标被 Host 拒绝，模型在同一 attempt 自动修复 1 次成功；第二、三课首次提交通过。真实运行未触发 retry-limit-reached 或用户停止后的自动重试（停止后旧任务尝试迟交被 Host 拒绝并按 Skill 停止）。

## 2. 本轮真实使用的 preset / persona

来源：仓库 `cordis.patch.yml` 的 `preset-course-author`。

- preset id：`course-author`；显示名：课程作者。
- persona：你是 dsh-learning-tutor 的课程作者。根据学习目标、基础和限制设计编程课程大纲；先确认大纲，再写第一课供预览，用户要求继续后再按大纲顺序生成剩余课程草稿。必须遵守 Course Author Skill 工作流；不自行确认大纲，不在只确认大纲时抢跑后续课，不保存到正式学习库，不直接写文件，不执行生成代码。
- 装配：persona、time-context、tool-skill、tool-ask-user、tool-web（fetch/search 配置存在但本轮实际 0 次检索）、compaction。未挂载标准 Shell/文件编辑工具；真实日志 `request/header.tools` 仍列出 21 个宿主共享工具，其中课程工具 8 个，实际只调用 `skill` 与课程工具。权限残余问题仍按独立安全专项跟踪。

## 3. Agent 可见的 8 个课程工具

| 工具 | 用途 | 真实调用/结果 |
| --- | --- | --- |
| course_create_draft | 创建草稿 | 1 次成功，返回 revision 0 |
| course_get_draft | 核对状态（非正常路径） | 仅停止恢复实验中旧任务核对 1 次；正常生成未使用 |
| course_save_outline | 保存完整大纲 | 2 次，首次 lesson id 非 kebab-case 被拒，修正后成功 |
| course_claim_first_lesson | 认领第一课 | 1 次成功 |
| course_write_first_lesson | 校验并保存第一课 | 2 次，首次缺目标表述被拒，第二次同一 attempt 成功 |
| course_claim_next_lesson | 认领下一剩余课 | 3 次成功（含停止实验中旧请求 1 次）；返回 outline、目标、attemptId、styleNotes、相关 handoffs |
| course_write_next_lesson | 校验并保存当前剩余课 | 3 次：停止后旧 attempt 1 次被拒；新请求下第二、三课各 1 次成功 |
| course_validate_draft | 只读 G0–G4 检查 | 真实模型在收尾时可调用；本轮正式 G0–G4 报告由验收侧对真实草稿运行同一 Host 实现导出 |

Agent 没有 confirm / continue / rebind / style / stop / publish 工具。真实 owner 操作均通过插件 UI：确认大纲、调整教学方式、生成剩余课程、停止生成、继续生成、保存到学习库。

## 4. Host 注入的续作与上下文载荷

- 大纲确认续作：draftId、revision、requestId 与“只生成第一课”指令。
- 「生成剩余课程」/「继续生成」续作：draftId、revision、requestId、已完成/总课数、课程级 styleNotes，以及逐课 claim_next→write_next 规则。真实提示包含用户反馈“适当加快节奏、代码注释和关键公式更详细、结合 JS/TS 类比、明确人工向量不代表真实语义”。
- 每课 claim 返回：当前 outline、唯一授权课时、attemptId、styleNotes、直接依赖+紧邻上一课的 handoffs。不返回既往讲义全文。真实上下文增长见 [context-analysis.md](context-analysis.md)。
