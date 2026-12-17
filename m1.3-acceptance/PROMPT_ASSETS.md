# M1.3 Prompt Assets

- `SKILL.md`：仓库 `skills/course-author/SKILL.md` 当前 v4 完整副本，promptVersion `course-author-m1.3-v4`；历史 v2 保留于 docs/m1.1-supplement，v3 保留于 git 历史/M1.2 archive。
- Course Author preset persona 未改；新增 `preset-learning-tutor`，id `learning-tutor`，显示名「学习助教」，order21；只装配 persona、time-context、compaction。
- 学习助教 persona：只讲解/答疑/代码分析，不设计改课；只依据用户消息中的课程目标/当前课/选区/问题与本助教会话近期问答；不足时请用户补充，不猜全文；用学习者语言，先用 JS/TS 类比再讲差异；不声称运行代码或修改课程；不读取无关主会话历史/私人资料/凭据。
- 真实重载 Host 后预设菜单已见「学习助教」。本轮未成功取得新助教真实工具表或模型 usage，不能声称已验证 tools上限/固定上下文大小。
