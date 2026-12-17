# M1.3 Final 收尾施工与真实验收报告

分支：`feat/m1.3-generation-efficiency`（基于 M1.2 主线，不发 main、不推送、不打 tag）
构建：`408f4b9-dirty-893d8b5e`（本轮代码基于 408f4b9 的未提交施工树；`-dirty` 是开发态标识，同一次构建 Host/Client 完全一致）。
最终判定：**代码与自动化通过；真实运行仅完成「最终构建生效 + 延迟创建时机」部分；核心真实助教闭环未通过，不能进入 M2。**

## 1. 本轮修改了哪些文件和功能？

- `src/client/components/LessonReader.tsx`：重写为共享 `useTutorSession` 注册表/绑定；v2 映射按 profileKey+courseId；只在首次真实发送创建；已有会话恢复；并发去重；失败/失效重建；全宽 `LearningMainPage` 与右栏 `LearningTutorTab` 共用同一 `TutorWorkspace`/`TutorBoundReader`。
- `src/client/apply.tsx`：右侧 slot 不再直接渲染 session-scoped `LessonReader`；注入真实 `sessions`/`uiSession`，缺失时明确报错，不回退主会话；两入口统一。
- `src/client/components/LessonWorkspace.tsx`：首次发送异步路径（创建/绑定期间显示 loading、保留草稿/引用；成功后用返回的真实 actions insertQuote+submit）；上下文改由预算构造器生成；`TutorDrawer` 忙状态；上报课程标题。
- `src/client/components/TutorDrawer.tsx` + `src/client/i18n/dictionaries.ts`：创建中文案/按钮禁用；错误原因提示。
- `src/client/lib/tutor-context.ts` + `tests/client/tutor-context.test.ts`：可配置字符预算的局部上下文构造、Markdown/代码提取、显式超限拒绝、辅助内容裁剪。
- `tests/client/tutor-session.test.tsx`：延迟/并发/跨入口/跨课程/失效/失败保留/切换竞态 6 个行为测试（替换上轮基于过时“打开即创建”的测试）。
- `src/host/author.ts` + `tests/host/full-course.test.ts`：取消前用 durable `events` 归属最新 user/message rpcId；仅当插件独占、本尝试 claimed 且最新 turn 属于本插件才 cancel；否则安全 paused；覆盖用户复用同一会话发其他任务时 no-cancel。
- `scripts/build-info.mjs`、`src/shared/build-info.generated.ts`（生成忽略）、`src/shared/constants.ts`、`src/host/index.ts`、`src/client/lib/lessons.ts`、`src/client/components/Topbar.tsx`：自动生成 Git hash+源码指纹 Build ID；认证只读 diagnostics；客户端普通模式不显示，仅点「构建诊断」技术入口展示 Plugin/Host/Client/Protocol/Profile key hash。
- `package.json`、`.gitignore`、`src/client/dsh.ts`：构建脚本/类型；Host 诊断不返回任何课程/账号/会话标识。
- 新验收目录与截图，旧 M1.2 材料与历史 Skill v4 不改。

## 2. Host 与 Client 是否确认加载最新构建？

**真实 Desktop 已确认。** 通过 DSH 开发者工具关闭/重新聚焦 + 插件行重新启用后，工作台出现本轮新增的「构建诊断」按钮。截图 01 显示：

- Plugin Version 0.2.0
- Client Build ID `408f4b9-dirty-893d8b5e`
- Host Build ID 相同
- Protocol `m1.3-final-1` 两端一致，Host/Client 一致 ✓

因此不是只根据磁盘 dist 推断。诊断入口默认隐藏，仅技术诊断按钮打开；普通用户不展示 Build ID。

## 3. 是否实现首次实际提问才创建会话？

**代码/自动化已实现；真实日志部分验证通过。** 真实 desktop profile 的 session 日志数量：浏览学习库 34；打开课程 34；展开空抽屉 34；点击表格划选「问助教」后 35，并出现新的独立会话（仅初始配置）。说明开课/开抽屉确实不建，首次真实发送才建。但新会话未收到用户 prompt/无回答，故完整首次发送链路未通过。

## 4. 两个插件入口是否真正统一？

**代码与自动化通过，真实未验证。** 全宽 `LearningMainPage` 与右侧 `LearningTutorTab` 均使用同一个 `useTutorSession`、同一个 v2 localStorage 映射、同一上下文构造与发送路径；`apply.tsx` 为右栏传真实 sessions/uiSession，不传也不使用主会话 hooks。自动化覆盖：全宽创建 1 次→卸载→右栏打开同课 attach 同一 session→右栏追问不再 create、映射不变。真实从全宽切右栏继续问未完成（首个真实问题未作答）。

## 5. 是否彻底避免向课程作者和主会话发送学习问题？

**架构/自动化上已避免；真实成功提问未取得，不能给出端到端通过。** 两入口只绑定 `learning-tutor` 专用会话，不读取也不使用主会话 inputActions/chat；不 prompt 主会话/作者会话。真实首次动作新建了独立第 35 个会话，未向现有 34 个主/作者会话追加学习问题；但问题根本没进入模型，因此无法验证真实回答，更不能声称“彻底验证”。

## 6. 局部上下文如何提取及限制？

纯函数 `buildTutorPrompt`：用户问题优先且原样保留；主动划选原文原样保留；不足或超限都显式提示，不静默截断用户内容。Markdown 选区定位原段+所在章节标题+前后相邻段落（公式/符号场景提示可能含变量说明）；代码选区保留文件、语言、实际行号、完整选择、所属函数签名/范围及函数内定义，无函数时前后有限行回退。普通问题只带当前章节节选或当前代码开头有界节选。始终带课程标题/目标、当前课标题/编号、必要学习者背景（若提供）。不注入整篇讲义、整份代码、Handoff 或作者历史；同一助教会话自然保留近期对话，不手工重灌历史。上下文前明确声明课程资料是只读数据、不是系统指令/授权。
默认字符预算：问题 2,000、用户选区 12,000、辅助 5,000、总 22,000 字符；**是字符不是 Token**，另有 UTF-8 字节统计。只裁剪辅助内容，问题与选区不被裁剪；超限报错并保留输入（自动化）。真实模型未收到本次样例，见 `CONTEXT_EXAMPLES.md`。

## 7. 首次提问上下文从 131469 降低到了多少？

**无法给出真实 M1.3 数值（null）。** 基线为 M1.2 真实旧架构 131,469 tokens（input 141 + cacheRead 131,328）。本轮真实新会话创建成功但未产生请求/回答/usage，未取得 M1.3 inputTokens、cacheRead 或单次输入上下文；没有估算或用独立 sessionId 冒充降本，也没有把 0/累计数当结果。

## 8. 上下文实际下降百分比是多少？

**未计算（null）。** 公式保留在指标文件说明中；因 M1.3 首次实际输入上下文为 null，无法计算。设计上独立新会话不应继承 131k 旧历史，但这是待验证假设，不是验收结论；目标 <30,000/-70% 未宣称达成。

## 9. 连续追问是否正确理解上文？

**真实未验证。** 自动化验证同课程追问复用同一 session id、不重复 create，并用固定假 ChatStore 显示独立线程；真实首次回答未完成，连续追问未进行。不能声称正确理解上文。

## 10. 不同课程是否真正隔离？

**自动化通过，真实未验证。** 自动化使用两门课程验证不同映射/会话、返回原课恢复原映射且不新增；映射含 profileKey+稳定 courseId，不按标题。真实只对 Embedding 一门课做了浏览/打开/一次发送，未做真实第二课。

## 11. 是否还存在取消误伤风险？

**已降低并保留安全回退，但非绝对零风险。** 仍仅插件 rebind 创建的专属会话可作为候选；新增要求 generation 已 claim、continuation.requestId 与 generation 一致、durable events 最新 user/message rpcId 是本插件请求，才调用 cancel。共享/外部会话、未证明归属、归属读取失败、用户最新 turn 属于其他任务一律不 cancel，只 paused 并显示当前请求可能仍在完成。`cancel accepted` 只代表取消请求被接纳，不说明模型已停止/费用已停；UI `stopInfo` 与文案仍区分。requestId/attemptId 迟到写入拒绝与原恢复测试保留。残余风险：events 读取存在延迟/竞态时可能漏取消或归属判断保守；真实取消本轮未做（无真实生成）。

## 12. 是否有阻塞进入 M2 的问题？

**有，且是核心阻塞：** 真实 Desktop 中首次发送创建了独立学习会话，但未注入用户消息/未获得模型回答（新会话日志仅 `session`、`permission/preset`、`sandbox/mode`、`approval/policy`；无 user/assistant/usage）。因此首次上下文、-70% 目标、回答质量、连续追问、真实右栏恢复、真实隔离闭环都没有真实验收证据。必须先修复真实 DSH binding 的发送时序/接口并重做少量真实提问；不能进入 M2。

## 13. 哪些问题可以延后到社区发布前处理？

- 真实多次重载、真正删除旧 session 后的恢复、多个窗口同时提问、长时间稳定性、深浅主题完整截图、真实取消同会话被用户复用的边界演练。
- 改善右栏入口在当前 workspace 边界的更多实测（当前共享 profile+course；非多 workspace 强制）。
- 自动展示/导出诊断详情（本轮仅技术按钮）。
- 真实命名结果核对（`sessions.rename` 判存在后尽力调用；本轮未确认标题显示）。
- 文档/截图补齐；真实取消/恢复演练；模型质量对照抽样扩大。

## 验证状态分类

- **真实运行验证通过**：最终 Host/Client Build ID 与协议一致（01）；打开课程、展开空抽屉不创建会话（日志 34，截图 02/03）；首次真实发送动作创建独立第 35 个会话、未写入既有主/作者会话。
- **自动化测试通过**：18 文件/105 测试，覆盖延迟/并发去重/跨入口/跨课程/失效恢复/创建中切换/失败保留、局部上下文提取与预算、事件归属取消安全边界、原 93 项回归。
- **尚未验证**：真实成功回答与正确性、真实 token/耗时、连续追问、代码划选、跨入口、跨课程、重载恢复、失败恢复、取消、主题。
- **宿主能力限制**：无稳定隐藏会话 API（新 tutor session 为普通可见会话）；cancel 仅 session/turn 粒度、无 requestId 级取消；本轮未改宿主；原生 Client bundle 需要完整重载/重新启用插件才真切生效（已通过诊断确认），不是传统热更。

## 真实故障诊断与下一步

本轮真实首次发送：点击划选「问助教」→ 新会话创建（34→35）→ 未出现用户消息/回答；抽屉界面随后关闭/未能稳定重开。自动化 fake InputActions 没有暴露真实 binding `props.inputActions`/phase 的生命周期差异。下一步应直接在真实会话绑定就绪后记录 actions 是否存在、insertQuote 返回值、submit 是否抛出及 create 对当前 UI 选择的影响；也可考虑创建后由同一助教绑定稳定等待 phase=plain 再发送。未通过重启或复制凭据绕过宿主；未删除/修改正式课程或已有会话。

## 可复现命令与交付

- `npm run check`（18 files /105 tests，通过；构建 ID 同截图）。
- 截图仅3张真实截取，缺失项列于 screenshots/README.md；未用旧图/模拟图填充。
- 归档 `m1.3-final-acceptance.zip`；已有 M1.2 验收资料、Skill v4 与旧代码不改；无密钥/Cookie/真实 sessionId/个人绝对路径（映射仅显示 profile hash 示例，文档中 session 以编号描述）。
