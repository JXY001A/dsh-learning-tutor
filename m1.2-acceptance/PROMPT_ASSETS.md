# M1.2 Prompt Assets (v3)

> 版本：`course-author-m1.2-v3`。本目录只导出面向课程作者的产品提示词资产，不包含 DSH 宿主内部系统提示词、凭据或私人会话。

## 文件

- `SKILL.md`：当前仓库 [skills/course-author/SKILL.md](../skills/course-author/SKILL.md) v3 的完整副本；运行时由 Host 以 `source:'runtime'` 注册为 `course-author` Skill。
- 历史 v1/v2：保留在 [docs/m1.1-supplement/prompt-versions](../docs/m1.1-supplement/prompt-versions)，未修改。
- preset 与 persona：见 [cordis.patch.yml](../cordis.patch.yml) 的 `preset-course-author`。

## 工具清单（8 个，仅课程内容；无确认/继续/停止/风格/发布工具）

| 工具 | 作用 | 关键约束 |
| --- | --- | --- |
| course_create_draft | 根据用户目标创建草稿 | 返回 draftId/revision/status |
| course_get_draft | 读取草稿视图 | 不返回讲义正文；正常续作路径不需要先调用 |
| course_save_outline | 保存完整大纲 | expectedRevision；>10 课需明确确认；旧确认/课时失效 |
| course_claim_first_lesson | 认领第一课 attempt | 只接受 active requestId；幂等；旧请求拒绝 |
| course_write_first_lesson | 校验并保存第一课 | lessonId 必须为第一节；无效不写文件；首次+最多2次修复 |
| course_claim_next_lesson | 认领唯一下一节剩余课 | 返回 outline、目标、attemptId、styleNotes、相关 handoffs |
| course_write_next_lesson | 校验并保存当前剩余课 | 绑定 draft/revision/lesson/request/attempt；返回 allLessonsGenerated |
| course_validate_draft | 只读 G0–G4 确定性质量检查 | 不返回正文、不调用模型、不确认/保存 |

## 续作消息要点

- 大纲确认：只生成第一课，不抢跑后续。
- 「生成剩余课程」：携带 draftId、revision、requestId 与课程级 styleNotes；Agent claim_next → write_next → 再次 claim_next，直到 `allLessonsGenerated:true`，结束时最多调用一次 validate。
- 校验失败：同一 attempt 自动修复最多 2 次；`retry-limit-reached` 或任何冲突/停止必须停手交给用户。

真实模型运行的 token 与调用数据未取得；见 `generation-metrics.json`。
