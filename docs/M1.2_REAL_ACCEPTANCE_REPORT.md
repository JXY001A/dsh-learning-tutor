# M1.2 真实产品验收报告

> 日期：2026-12-17（Asia/Shanghai）　｜　分支：`feat/m1-course-generation`　｜　最终课程：`embedding-numpy`
> **验收状态：真实 DSH Desktop 模型会话完成三课生成、owner UI 确認/风格/停止恢复/保存、正式学习库阅读、参考代码、分屏、划选问教与主题验证；技术验收可用，教学质量发现 1 处应修正的局部措辞问题与 1 处编辑清晰度问题。**

## 1. 恢复上下文与实际基线

- `main` 已包含 M1.1（`05325ed`）及证据脱敏提交；M1.2 工程施工位于 `feat/m1-course-generation`：`a4c43e1`、`b97ccb7`、`d81e52c`。
- 本轮先修复 Skill v3 首课流程中“修到通过即可”的旧描述，与 Host 强制规则统一为：**每课首次提交后最多自动修复并重新提交 2 次；`retry-limit-reached`、用户停止、revision/request/attempt 冲突立即停止**。Host 强制上限 `MAX_AUTOFIX_RETRIES=2` 未修改。
- 重新执行 `npm run check`（typecheck、lint、16 文件 / 92 测试、Host+Vite 构建、包产物检查）通过。真实运行中发现的阻塞问题修复后再次通过：Client 轮询原先在自动修复的短暂 `needs_retry` 状态停止，可能导致 UI 停留旧失败状态；现对 `needs_retry && continuation.state==='requested'` 持续轮询。修复提交：`8853cea`。
- 重新启用正式 Desktop 的「学习教程」插件行（停用→启用；修复后又重载一次）加载最新 Host/Client。影响仅插件；当前施工会话未关闭、未重启。当前施工会话工具表实时出现 8 个 `course_*` 工具，页面新增停止/风格/逐课状态，证实运行 Host/Client 已是新构建而非旧 Host。

## 2. 草稿复用区分与 promptVersion

- **未复用 M1.1 旧 Embedding 草稿** `draft-55a22c8abd5b`（标题《从查表到语义：用 Python 和 NumPy 动手理解 Embedding》）。它属于 M1.1 真实证据，仅有首课、绑定旧会话、为 `course-author-m1.1-v2` 时期产物；本轮目标是统一三课目标并采集完整自然语言→大纲→首课→风格→后续课→保存的真实链路，旧草稿的旧大纲目标/会话不匹配，且不能为复用而覆盖既有草稿。
- 旧草稿及其他现有草稿均未修改/删除，本轮结束后仍保留。没有使用 fixture、Mock 或手工编写内容替代模型输出；正式课程全部三课 Markdown、参考代码、handoff 均为本轮真实 `deepseek-flash` 模型产出（占位/测试文本只存在于自动化单测临时目录，不进入归档）。
- **本轮新草稿** `draft-25bd74891155`，由新建真实「课程作者」会话生成，正式保存后 `course.json.provenance.promptVersion = course-author-m1.2-v3`，`origin=generated`，标题《从零理解 Embedding：用 NumPy 搭一个相似度检索器》。真实使用的 Skill v3 含本轮重试规则修复。

## 3. 真实环境与模型

- DSH Desktop **0.3.0-rc.3**；正式 `desktop` profile（按用户本轮授权执行已声明的真实生成与 owner 保存）；Agent preset `course-author`。
- provider `deepseek-official`；日志模型名 `deepseek-flash`（UI 显示 DeepSeek-V4.1-Flash Low）；reasoningEffort `low`；contextWindow 1,048,576；maxTokens 256,000；请求头工具表 21 个。
- 真实调用工具仅 `skill` 与课程工具；Web 检索/抓取 0 次。模型工具记录及 usage 来自该会话日志，原始日志、sessionId、个人路径未导出；截图已裁剪为插件内容区，不含侧栏私人会话、账号、余额、API 凭证或 Cookie。

## 4. 真实生成结果

```text
普通目标意图（新建课程作者会话）
 → course_create_draft（1 次成功）
 → course_save_outline（首次 id 非 kebab-case 被拒，自动修正后成功）
 → 插件草稿卡「确认大纲」（owner UI）
 → 只生成第一课：claim_first → write_first（首次缺少清晰学习者目标被拒）
                    → 同 attempt 自动修复 1 次 → 静态校验通过 → first_lesson_review
 → Reader 预览第一课
 → 「调整教学方式」自然语言反馈 → Owner UI 保存为课程级 styleNotes（revision 不变）
 → 「生成剩余课程」→ generating_remaining
 → owner「停止生成」→ paused；旧任务迟到 write 被 Host attempt-stale 拒绝，已生成第一课保留
 → owner「继续生成」→ 新 requestId；旧任务向用户说明停止并结束，新任务被会话队列处理
 → claim_next → write_next（第二课首次通过）→ claim_next → write_next（第三课首次通过）
 → course_review（全部已生成并通过）
 → 真实 inspectDraftQuality G0–G4 全通过
 → 完整草稿预览（3/3）
 → owner「保存到学习库」→ 逐课重读严格复验 → staging → 原子入库 courses/embedding-numpy
 → 正式课程列表 1 门 / 三课三代码文件 → Reader 逐课阅读/代码/分屏/问助教
```

三课最终标题与内容：

1. **第 1 课：Embedding 向量与查表——从词到矩阵的一行**。12×4 人工主题表、token/维度/shape、`lookup_vector(word, word_to_id, matrix)`、未知词 None、结构错误 ValueError；参考 `embedding_lookup.py`。
2. **第 2 课：相似度与余弦——比较方向，而不是长度**。点积/L2/余弦、同向垂直反向探针、正数缩放不变、零向量/维度/非一维拒绝、`cosine_similarity(a,b)`，复用同表同函数；参考 `cosine_similarity.py`。
3. **第 3 课：把积木拼起来——Embedding 查表与 Top-K 相似度查询**。`search_similar(query,k,words,word_to_id,matrix)`、排除自身、全精度降序/同分 ID 升序、非法 k/未知词/零查询/坏表拒绝、可独立运行 `embedding_demo.py`。

实际产物完整复制在 [generated-course/](generated-course/course.json)（正式 `course.json` + 三份完整 README + 全部参考代码），原始实际 handoffs 在 [handoffs/](handoffs/)（每课 5,251 / 6,003 / 7,135 字节）。正式包不包含 handoff、草稿管理文件、sessionId/requestId/attemptId、聊天或私人画像。

## 5. 真实交互验收逐项结果

| # | 项目 | 结果 | 真实证据/说明 |
| ---: | --- | --- | --- |
| 1 | 创建课程大纲 | **实测通过** | 新真实会话输入目标，模型 5 次请求，call记录 create→save outline（含1次自动修正），草稿卡出现 |
| 2 | 用户确认大纲 | **实测通过** | 插件卡真实「确认大纲」owner 操作；草稿 confirmedRevision=1，转 generating_first_lesson |
| 3 | 生成第一课 | **实测通过** | 绑定会话仅生成第一课；首交无效未落盘，同 attempt 自动修复 1 次成功；Host claim→save 115.712s |
| 4 | 第一课预览 | **实测通过** | Reader 打开 `preview-draft-25bd74891155/lesson-1-vectors-and-lookup`，Markdown/表格正常 |
| 5 | 调整教学风格 | **实测通过** | UI 输入“适当加快节奏；代码注释和关键公式更详细；多结合 JS/TS 类比；明确人工向量不代表真实语义”；styleNotes 保存，revision/confirmed 仍 1；续作提示实际带入 |
| 6 | 生成剩余课程 | **实测通过** | owner 点击；真实模型第二、三课首次提交都通过，无重复写第一课 |
| 7 | 查看逐课进度 | **实测通过** | 展开大纲显示第一课已完成、第二课等待/后续生成中；页面文案“正在生成第2/3课（已完成1课）”“第3/3课（已完成2课）”；终态三课 validated |
| 8 | 停止与恢复生成 | **实测通过（真实异常）** | UI 停止→paused、continuation/generation 清空；旧任务迟到 write 被拒绝并在会话中说明停止；UI 继续→新 requestId；旧任务未写入第二课，新任务最终完成全部三课 |
| 9 | 完整课程预览 | **实测通过** | course_review 后 UI「预览课程草稿（3/3课）」打开 Reader；正式侧另逐课打开并核对第1/2/3课标题、正文、公式表格与代码 |
| 10 | 质量检查 | **实测通过并有审查发现** | Host `inspectDraftQuality`真实运行 G0–G4 全 true；另有手动静态与外部运行检查，发现 R1/R2见§7 |
| 11 | 用户确认保存到学习库 | **实测通过** | 点击「保存到学习库」后状态 published，正式目录出现 `embedding-numpy`；未伪造 HTTP 请求 |
| 12 | 从学习库重新打开 | **实测通过** | 滚动到正式课程列表（1门/3课/3代码文件/生成），打开第1、2、3课 Reader 标题正确 |
| 13 | 阅读讲义、参考代码、分屏 | **实测通过** | 正式第1课讲义、参考代码 Tab、分屏对照截图；另三份代码外部实际运行通过 |
| 14 | 划选文字提问 | **实测通过** | 在正式分屏讲义拖选文字出现「问助教/复制」，点击问助教、提交后 AI 助教抽屉展示真实引用线程与真实模型回答（回答解释 Embedding 主题分量与人工构造边界） |
| 15 | 浅色与深色主题 | **实测通过** | 设置外观切深色，插件讲义/代码/分屏/AI 抽屉均跟随暗色；验收后已切回原来的浅色主题 |

补充：真实 UI 轮询阻塞缺陷由本次运行发现并修复重载；修复后的完整生成主流程在重载后一次完成。旧任务停止后的迟到拒绝是产品真实行为，不是脚本模拟工具返回。

### 截图索引（均来自真实 Desktop，仅裁剪/脱敏，未合成、未修图）

- `01-outline-review.jpg`：真实大纲草稿卡、待确认。
- `02-first-lesson-review.jpg`：第一课可预览、重试1次、三个 owner 按钮。
- `03-style-feedback-form.jpg`：自然语言风格反馈填写界面。
- `04-style-contract-saved.jpg`：课程级风格约定已保存。
- `05-generating-progress-lessons.jpg`：展开大纲，第一课已完成/后续等待生成，真实进度。
- `06-stopped-paused.jpg`：停止后 paused、已完成成果保留。
- `07-resumed-generating.jpg`：继续后重新进入 generating_remaining。
- `08-full-course-review.jpg`：三课全部生成、质量摘要、保存/预览。
- `09-full-draft-preview-reader.jpg`：完整草稿预览打开 Reader。
- `10-saved-to-library.jpg`：草稿卡 published/已保存到学习库、正式课程计数1。
- `11-formal-library-course.jpg`：正式课程卡与三课列表、每课一个代码文件。
- `12-formal-reading-notes.jpg`、`13-formal-reference-code.jpg`、`14-formal-split-notes-code.jpg`：正式第1课讲义/代码/分屏。
- `15-selection-toolbar.jpg`：真实划选工具栏。
- `16-tutor-quoted-answer-light.jpg`：浅色分屏+AI助教真实回答。
- `17-dark-theme-split-tutor.jpg`：深色主题真实分屏/代码/助教回答。

## 6. 真实性能、Token 与上下文

完整逐请求表见 [generation-metrics.json](generation-metrics.json)，分析见 [context-analysis.md](context-analysis.md)。核心实测：

- 正常课程生成 **14 次模型请求**，累计 `totalTokens=853,260`（未缓存 input 42,973、output 75,055、cacheRead 735,232、cacheWrite 0）；这只是实际计量汇总，不等同实际计费金额。
- 另有用户停止实验开销 4 次请求 / 301,355 tokens（其中迟到第二课输出 18,608 tokens 未落盘）；Reader 真实问教 1 次 / 132,541 tokens。整个真实会话 19 次模型请求、累计 1,287,156 tokens。
- 每课 Host 观测（claim→save，含模型推理，不含 queue 等待前后全部时间）：

| 课 | 模型 | 模型请求数 | 自动修复 | input / output / cacheRead / total（该课正常路径） | 单次最大输入上下文 | Host claim→save | Markdown / 示例 / Handoff |
| --- | --- | ---: | ---: | --- | ---: | ---: | --- |
| 1 | deepseek-flash | 4 | 1 | 3,011 / 24,970 / 163,840 / 191,821 | 56,632 | 115,712 ms | 16,952 / 1,789 / 5,251 B |
| 2 | deepseek-flash | 2 | 0 | 4,604 / 9,798 / 168,192 / 182,594 | 88,551 | 22,989 ms | 19,404 / 5,184 / 6,003 B |
| 3 | deepseek-flash | 2 | 0 | 6,022 / 27,121 / 196,224 / 229,367 | 103,992 | 104,362 ms | 20,633 / 7,557 / 7,135 B |

- 课程总结回复另有 1 次请求 / 131,392 tokens，属课程收尾，不归入单课生成。第2课未含停止实验的额外 301,355 tokens。
- **单次请求上下文确实增长**：正常成功写课请求为 48,948 → 88,551 → 103,992（第2课较第1课 +80.9%，第3课再 +17.4%）；不能用累计 Token 是否递增判断上下文。
- **Handoff 对连续性有效，但同会话中没有降低总上下文**：Host 只返回直接依赖+上一课 handoff 与紧凑指令；DSH 仍保留历史模型输出/工具参数，cacheRead 持续增加。显式新建会话可换干净上下文，但本轮未做自动 worker 隔离，也未做同主题对照实验。5–10 课只能推断，见分析文档。
- 另：DSH还记录了3个标题生成附属请求事件，无 usage，未计入。无网页检索调用。Host 工具上下文不暴露 model/token，草稿 metrics 中这些字段仍为 null；以上数值来自宿主可访问脱敏会话日志，非插件估算。

## 7. 教学质量验收

### 7.1 Host 确定性 G0–G4

对真实草稿（course_review、revision 1）运行现有 `inspectDraftQuality`，原样结果见 [quality-report.json](quality-report.json)（之后仅追加人工审查/外部运行字段，未改 Host 结论）：

| 维度 | 结果 | 说明 |
| --- | --- | --- |
| G0 结构与安全 | 通过 | Course Pack 形状、安全路径、大小、Markdown 结构、围栏、占位符均无问题 |
| G1 教学完整性 | 通过 | 每课目标、示例、练习、检查点等最低项齐全；不等于措辞语义无误（见 R1） |
| G2 技术正确性（静态） | 通过 | 无虚假“已实际运行通过”声明；未记外部来源，版本敏感事实未独立核实；Host 不执行代码 |
| G3 跨课连续性 | 通过 | 依赖顺序、已完成 handoff 结构、真实示例引用均通过 |
| G4 可保存性 | 通过 | 三课齐、当前 revision 已确认、Course Pack strict 通过；之后 owner 保存成功 |

统计：3 课、3 参考代码文件、预计 165 分钟、Markdown 56,989 B、handoff 18,389 B、示例 14,530 B。保存后正式清单含 title/goal/summary/technicalContext/provenance/lessons；无草稿内部文件。

### 7.2 人工可复核静态检查（施工 Agent 审查，非独立人类同行评审）

- **数学公式**：点积、L2 长度、余弦公式、缩放不变性、零向量分母为0的解释、同向/垂直/反向 1/0/-1 锚点手算正确。唯一文字错误 R1：第二课写“若想表达‘越小越不相似’，常用余弦距离 1-cosine”，方向说反；应改为“越小越相似/越大越不相似”。紧随其后的 0/1/2 与后续按距离小分在前均正确，属局部措辞缺陷，不否定公式与代码。
- **示例数据**：统一 12×4 人工主题表（动物/交通/食物/编程）值、行序三课一致；猫狗高相似来自人为设置，全表非负故高分都正；独立探针/同分3维表只验证数学性质并明确声明。没有用人工向量证明真实语义。
- **预期输出**：三份参考程序实际运行输出与文档完全一致（见7.3）。数值 0.999905/0.999209/0.089030 等、猫狗 0.999209、样本公式手算全部吻合。
- **签名/接口连续性**：`lookup_vector(word, word_to_id, matrix)`、`cosine_similarity(a, b)`、`search_similar(query, k, words, word_to_id, matrix)` 在三课与 handoff 中名称、参数顺序、返回/异常约定一致；第三课单文件原样保留前两函数，最终示例独立运行。
- **先修知识/连贯**：查表→方向分数→Top-K 递进清晰，第一课明确不教余弦，第二课不假设排序，第三课先校验整表再检索。JS/TS 类比自然（users[id]、reduce、Math.sqrt、比较器）。小门槛：`lambda`、`try/except`、类型标注首次出现在练习/参考，但答案可直接照抄；R2 第三课挑战文字“向量依次为…三次重复…”略拗口，代码/答案无歧义。
- **练习与检查点**：每课 6–7 条可观察检查点；基础/变化/挑战+折叠答案，强调先预测再验证、破坏性输入、迁移改数据；不是只把例子换数字。
- **第三课总目标**：真实 `embedding_demo.py` 可独立运行，查表、余弦、排除自身Top-K、未知词、非法k、零查询向量、表结构问题、同分稳定均实现并实测。单查询 Top-K 内部遍历全部候选；没有单独“一次传多个词的批量 lookup API”，但本轮大纲目标不要求该独立 API，交付目标已达成。
- **人工向量边界**：三课、handoff、真实会话回复反复声明人工主题表/探针不是训练所得，不证明真实语义；对真实 Embedding 的训练/分词/上下文/评估列为后续，范围控制好。

### 7.3 实际代码运行（插件外验收手动执行，与静态检查分开）

严格区分：**插件没有自动执行生成代码，也没有新增该能力。** 验收侧在插件之外，将归档的真实参考代码用 Python **3.12.14** + NumPy **2.3.5** 手动运行：

- `embedding_lookup.py` 退出码 0：输出词表12、形状(12,4)、猫/Python 向量、鲸鱼 None，与文档一致。
- `cosine_similarity.py` 退出码 0：1.000000/0.000000/-1.000000、点积10/100、缩放后余弦仍1、零向量和维度错误消息、猫狗0.999209 均与文档一致。
- `embedding_demo.py` 退出码 0：三组 Top-3 与文档一致（猫：老虎/狗/自行车；Python：算法/数据库/火车；面包：香蕉/苹果/自行车）。
- 另写一次性外部断言（不写入插件、不改课程）：30/30 通过，覆盖 copy 保护原表、非二维/行数不符、扩展13行练习、余弦非一维拒绝、k=0/-1/1.5/True/False、k=12返回11项且不含自身、未知词/零查询/少一行/ID错位拒绝、改自行车行后跃居第一、同分按ID、0.999950/0.999800探针。

因此：静态检查仅证明结构/内容最低项；模型自检自称“尚未实际运行”不等于独立证据；以上外部实际运行证明参考示例在当前环境可执行且主路径/声明边界与文档一致；不等于所有可能输入/其他 Python/NumPy 版本均已验证，也不是独立人类教学质量认证。

### 7.4 结论与建议

- **可交付使用级别：技术上完整可运行，教学结构良好、边界诚实，整体适合目标学习者。**
- 建议在对外发布/宣传前修正 R1 余弦距离引导句（局部概念方向写反）；R2 可顺手润色。两处均为文字缺陷，G0–G4通过且参考代码实际运行通过。为保留真实模型产物原貌，本轮归档未手工改动其 Markdown/代码。
- 未发现需要重做课程结构、重生成整门课或阻塞入库的缺陷。

## 8. 真实保存验证

- owner 点击保存后：`draft.publication={courseId:'embedding-numpy',revision:1,lessonCount:3,publishedAt:2026-12-17T11:24:39.521Z}`，状态 published。
- 正式目录实际文件：`course.json` + 三课 `README.md` + 三个 examples，无 `handoff.json`、无临时 staging、无草稿管理字段。正式 `provenance`：origin generated、promptVersion course-author-m1.2-v3、source course-author:draft-25bd74891155、createdAt 草稿创建时间（source仅本地草稿标识，不是会话或凭据）。
- 正式课程列表出现 1 门课（此前0），三课可打开；保存过程未覆盖其他草稿或课程。

## 9. 已知限制与未验证项

- 未真实触发 `retry-limit-reached`：本轮第一课仅失败1次后成功；Host 强制上限由自动化测试覆盖，真实仅验证首次+自动修复成功路径。
- 未重新实测 DSH 进程重启后草稿恢复、生成过程中插件重载、原会话并发忙队列、自动新建 worker；停止/继续真实已验证，M1.1 rebind 历史证据仅作参考。
- 自动修复轮询缺陷已修复；但会话 transcript 累积和停止不能取消已发起模型调用仍是架构限制：停止实验真实多花301,355 tokens。
- 自动独立 worker 上下文未实现；一个绑定会话完成全部课，成本随历史增长。5–10课推断见分析，未做对照或十课实测。
- preset 请求头仍暴露21个宿主共享工具，实际只用了skill与课程工具；全局工具残余权限仍属独立安全专项，发布前需处理或披露。
- 课程未人工修改；R1/R2保留为真实输出质量问题。无独立外部人类评审、无真实预训练 Embedding 接入、无 Mermaid、无自动判题/M2；正式用户数据只新增本次已授权验收草稿与正式课程，旧草稿保留。

## 10. Git 提交记录（本地，不推送）

- `8853cea` fix(m1.2): align skill retry wording and poll through automatic retries（Skill v3统一重试+Client自动修复期间轮询）
- 之前：`d81e52c` docs pending acceptance、`b97ccb7` 风格/停止/重试/质量、`a4c43e1` M1.2基础；`8bf4e31` main（M1.1合并+脱敏）。
- 本报告、`m1.2-real-acceptance/` 归档及指标随后以文档提交记录在 `feat/m1-course-generation`；本阶段不合并 main、不推送、不打 tag、不发布。

## 11. 归档清单与脱敏

```text
m1.2-real-acceptance/
  REPORT.md                    本报告
  PROMPT_ASSETS.md             本轮真实 Skill v3 / preset / 工具与续作载荷
  SKILL.md                     本轮实际使用的 v3 完整副本
  generation-metrics.json      真实逐请求 usage、阶段与逐课汇总
  quality-report.json          Host真实G0–G4 + 人工静态审查 + 外部运行验证
  context-analysis.md          上下文增长、Handoff效果、十课推断、问题解答
  generated-course/            正式保存的真实 course.json、三课全文、全部示例代码
  handoffs/                    三课实际 handoff.json
  screenshots/                 17张真实插件UI裁剪截图
```

归档不含 API Key、Cookie、账号手机号、余额截图、登录凭据、真实 sessionId、原始会话日志或本机个人路径；截图仅保留插件内容区域。压缩包：`m1.2-real-acceptance.zip`。
