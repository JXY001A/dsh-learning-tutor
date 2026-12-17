# M1.3 上下文策略

## 1. 学习助教（源码/自动化方案已实现，真实验证待补）

- `LearningMainPage` 不再以用户当前主会话作为助教上下文。`LessonWorkspace` 把当前课程 id 上报；`useTutorBinding` 在 localStorage v1 map 中查每课程专用 DSH session id。
- 首次打开某课程：通过真实 `ctx.sessions.create({agentPreset:'learning-tutor'})` 懒创建一个会话并保存映射；同一课程返回/切换章节复用同一 session id，连续追问自然保留近期问答；不同课程用不同 session，不继承课程作者转录。
- 绑定：`sessions.retain(id,{source:'lessonTutor',facets:{conversation:true}})` → `uiSession.bindingSource`；从真实 snapshot 的 chat/input/inputActions 驱动现有 `TutorDrawer`，保留流式、引用/复制/定位 UI。切换课程/卸载仅 release binding，不删除会话。
- 上下文预算（只注入必要内容）：`learning-tutor` persona 固定简短规则；每条提问仅带用户问题、划选文字、当前课标题/章节/行号、课程标题与课程 `goal`。不注入完整讲义、所有代码、Handoff、course-author 工具输出或主会话历史。同一课程近期问答由该助教会话自身保留；DSH compaction 插件保留。没有把用户全部背景画像注入。
- `collectTutorThread` 仍从绑定 chat snapshot 只抽取带助教标记的提问和后续回答。MainPage 绑定 hook 顺序稳定，空 store 快照引用稳定，避免重渲染循环。
- 失效重建：若 localStorage 映射存在但 session list 已无且不是刚创建，则移除映射并创建新 tutor session。完整自动化仅覆盖首次创建和隔离线程；真实删除/重载未验证。

## 2. 课程作者（未新增自动 worker，仅低风险提示词优化）

- 沿用绑定 course-author 会话，Host 原有按需上下文（outline/当前课/styleNotes/相关 handoff）不变。
- Skill v4 强化 handoff 紧凑、最终回复 2–3 句；没有改 Host 返回结构，也没有把逐课独立上下文做成自动方案（需更大重构，后置）。
- 真实 M1.2 已证明同会话输入上下文增长；M1.3 未做真实新生成，因此生成成本改善**未实测**。

## 3. 方案比较

| 方案 | 宿主支持 | 缓存利用 | 上下文/Token | 速度 | 连续性 | 复杂度 |
| --- | --- | --- | --- | --- | --- | --- |
| A 当前同会话增量 | 已真实验证 M1.2 | 高 cacheRead | 历史累积，最大单请求131k | 有缓存可能快 | 强 | 低 |
| B 每课一个独立课程作者会话 | create/preset支持；需 Host/Client编排 | 跨课缓存少 | 每课仅大纲+style+相关handoff，消除旧输出转录 | 可能因冷启动变慢 | 靠handoff维持 | 中 |
| C 整门课程独立 worker 会话 | create/preset支持；插件可显式新建 | 课程内高 | 去掉主会话固定历史但课程内仍增长；应按2–3课轮换 | 首次稍慢 | 强 | 中低（推荐下一步） |

结论：助教优先每课程独立会话；生成侧推荐下一轮将剩余课生成绑定到一个显式 course-author worker（一课程一个，必要时轮换），本轮未实施。仅3课数据，5–10课不能保证。

## 4. 目标与实测状态

M1.2 基线首次助教请求输入上下文 131,469（其中 cacheRead131,328），是旧架构在课程作者会话上直接提问。M1.3 新独立 session 首次提问预期无需继承这些历史，理论上接近 fresh tutor 固定上下文，但**本轮未取得真实新请求数据**，不得宣称已降到30k以内或降低70%。见 metrics-before-after.json。
