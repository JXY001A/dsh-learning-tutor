# dsh-learning-tutor

> 学习教程 · 选中即问 — 一个 DeepSeek Harness 的全宽 AI 学习工作台。

在 DSH 左侧导航点「学习教程」，打开全宽学习页；课程讲义、参考代码、分屏对照、划选提问和 AI 助教都在同一页完成。也可以把它当作右侧边栏标签使用，边聊天边读。

> **当前状态：0.2.0 + M0 统一学习库 + M1.2 课程作者全量草稿与保存入学习库 + M3.3 浏览器 Python/NumPy 练习沙箱。** 真实 DSH Desktop 课程作者会话已完成三课 Embedding 课程生成、owner 确认/风格调整/停止恢复/保存、正式库阅读、参考代码、分屏、划选问教与浅深主题验证；实测指标与人工复核发现见 [M1.2 真实产品验收报告](docs/M1.2_REAL_ACCEPTANCE_REPORT.md)。 主会话输入学习目标后，Course Author Skill 生成课程大纲草稿；用户在插件 UI 确认后，Host 先请求原会话只生成第一课供预览；用户看过首课后点击「生成剩余课程」，会话按大纲顺序逐课生成剩余课时并逐课校验保存到草稿。全部课时完成后，用户可在插件预览完整草稿并点击「保存到学习库」，由 Host 再严格校验并原子写入正式 `courses/`。课程作者不会自行确认、继续或保存；课程生成、导入和浏览都不会自动执行代码。阅读页的练习副本只在用户显式运行时于浏览器沙箱内运行 Python，细节见 [浏览器 Python 运行时](docs/PYTHON_RUNTIME.md)。

![课程总览与全宽学习工作台](docs/images/overview.jpg)

## 架构一张图

![DSH 插件架构总览](docs/architecture.svg)

图里的 Host、Client、Slot 和会话桥分别是什么、接入一个 DSH 插件还需要哪些条件，见 [架构总览与接入条件](docs/ARCHITECTURE.md)。

## 技术栈

- **语言与 UI**：TypeScript（strict）、React 19、自定义 CSS；`src/client` 为浏览器端源码。
- **无头原语**：Radix UI（Dialog、Select、Tabs、Tooltip），负责键盘、焦点和 ARIA 行为，视觉由 `.lr-*` 样式控制。
- **构建**：Vite 6 输出浏览器端单文件 bundle；Host 用 `tsc` 输出 ESM。
- **状态**：Zustand，每个阅读器实例拥有独立的 workspace store。
- **图标**：`@material-symbols/svg-400` 的 Outlined 图标，经 `Icon` 组件内联为 SVG，无远程字体请求。
- **Markdown**：`react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex` + KaTeX；原始 HTML 经 `rehype-raw` 后由 `rehype-sanitize` 白名单清洗，支持 `<details>` 折叠块。
- **测试与质量**：Vitest + Testing Library（jsdom）、ESLint、TypeScript 三套 tsconfig 检查。

## 现在能做什么

- **左侧一级入口**：`学习教程` 与「插件」「自动化任务」「上下文洞察」并列；点击后占据主区域，保留左侧导航。右侧栏原标签页继续可用。
- **章节目录交互（M2.1.2）**：点击目录立即选中目标，平滑滚动到章节；滚动期间不闪过途经章节，滚轮/触控/键盘会中断程序化滚动并恢复真实位置跟随，快速连点以最后一次为准，底部章节无法顶对齐时仍保持选中；支持 prefers-reduced-motion。目录与课时选择列表使用柔和的语义化导航 Token（浅深两套），无左侧色条/描边/滑动指示条，选中仅改变背景和字重，保留键盘 focus-visible。
- **学习库首页（M2.1.1）**：顶部目标输入框与轻量学习偏好 Popover（窄面板为覆盖层，不推动页面；示例 chip 只填入不提交；输入法合成期间忽略快捷提交）、继续学习卡片（仅在有真实阅读记录时出现，不重复展示课时编号）、**互斥**的全部课程/草稿/生成中三个分类（全部课程只显示正式课程，草稿只显示未发布非活跃草稿，生成中只显示活跃任务；计数按稳定 ID 分开计算）、默认折叠课时的紧凑课程行（点击课程主体恢复上次课时或进入第一课，可显式展开课时）、紧凑草稿行（标题/状态/说明/已完成课时/更新时间/主操作 + 查看详情）。顶栏保留品牌、导入课程与更多菜单（学习库目录、只读信息、刷新、构建诊断收纳其中）。旧版导入为模态预览，409 过期后需重新预览再确认。
- **创建请求可靠性（M2.1.1）**：每个明确的课程创建意图使用稳定 `clientRequestId`；Host 在 profile 学习库根目录的 `.author-start-requests/` 持久化幂等记录并在进程内合并并发重复提交，同 ID 不同目标/ profile 返回 409；网络响应丢失后重试复用同一 ID，页面刷新/返回后恢复观察，超时显示提示并提供「重新检查状态」（只读状态，不重复投递模型任务）；草稿创建与大纲保存分开判定；认证/明确终止失败立即停止等待，临时网络错误有限退避。
- **学习库首页（M0）**：展示每个课程的目标、来源、课时与参考文件数量；课程下直接列课时。
- **统一学习库（M0）**：读取 `DSH_HOME/data/learning-tutor/<profileName>/courses/` 下的 Course Pack v1；课程与课时的稳定 ID、可变课时数、任意语言参考代码。
- **课程作者（M1.2）**：主会话加载 `course-author` Skill；对应 `course-author` Agent preset 也可在新建会话时选择。Host 提供 8 个 `course_*` 工具：创建草稿、读取草稿、保存大纲、认领/写入第一课、认领/写入后续课、只读质量检查 `course_validate_draft`；确认、开始后续课和保存到学习库均为 owner-only 路由，没有对应 Agent 工具。学习库首页草稿卡展示完整大纲、每课生成进度、确认/继续/新建会话、预览完整草稿和「保存到学习库」按钮。未保存草稿及生成中的课时只在 `.drafts/` 和只读预览中，不会半发布到 `courses/`。
- **旧版导入（M0）**：学习库首页的「导入旧版课程」先展示预览，确认后才能复制为 Course Pack；不会修改原目录。
- **阅读工作台**：52px 顶栏、可折叠章节目录、Markdown 讲义、参考代码、可拖动分屏对照。
- **Python 练习副本（M3.3）**：从参考代码打开独立可编辑副本（带行号，Tab 插入四个空格，Cmd/Ctrl+Enter 运行），提供运行 / 停止 / 重置与 stdout / stderr / 返回值 / 运行状态 / 耗时；重置或切回参考视图可恢复原样，课程参考源码始终只读、不被修改。代码只在显式点击时通过浏览器端沙箱执行（随包内置的固定 Pyodide 0.27.7 + NumPy 2.0.2，每次运行新建 `sandbox="allow-scripts"` 不透明源 iframe + 严格 CSP + 一次性 Worker，无网络、无宿主文件/Python/Shell/Node 路径，不自动运行）；在运行中编辑代码、切换参考/文件/视图或卸载会取消当前运行。首次运行会按需加载约 16 MB 的同源内置资源。运行边界、限制与 API 见 [docs/PYTHON_RUNTIME.md](docs/PYTHON_RUNTIME.md)。
- **选中即问**：在讲义或代码中划选文本，浮出「问助教 / 复制」；点击「问助教」会把带局部上下文的引用与问题送入该课程独立的 `learning-tutor` 会话。
- **AI 助教抽屉**：展示该课程独立学习会话的历史、流式回答与追问；首次真正发送时才创建会话，全宽与右栏共用同一映射。局部上下文有字符预算，不注入整篇讲义、Handoff 或课程作者历史。
- **个人笔记（MVP）**：顶栏「笔记」打开独立笔记中心，支持新建、编辑、列表、搜索和删除；在讲义或代码中划选文字后可点「记到笔记」把选中文本连同课程 / 课时 / 章节 / 行号来源保存为笔记。笔记由 Host 持久化到当前 profile 的独立 `notes/` 目录，不修改课程源文件。
- **主题**：跟随 DSH 的浅色 / 深色主题信号，不改宿主主题。
- **Markdown / 数学**：GFM 表格、任务列表、代码块、表格、引用、`<details>` 折叠块、行内公式和块级公式；公式由 KaTeX 渲染。

## 安装

环境：DeepSeek Harness 0.3.0-rc.3（`engines.dsh: ^0.3.0-rc.3`）、Node.js 22.19+、pnpm 11。

包入口指向构建产物：Host 为 `dist/host/index.js`，Client 为 `dist/client.js`。源码在 `src/`。

```bash
git clone https://github.com/JXY001A/dsh-learning-tutor.git
cd dsh-learning-tutor
pnpm install        # prepare 会执行一次构建；也可以显式运行 pnpm build
pnpm build
```

1. 打开 DSH 的 **插件** 页面。
2. 选择 **添加插件 / 安装第三方插件**。
3. 填入本仓库地址，或本地项目的绝对路径。
4. 安装后启用，左侧导航就会出现 **学习教程**。首次打开如果看不到入口，刷新页面或重启对应插件行。

> 从 0.1.0 的旧单文件形态升级时，`package.json` 的 exports 已改变。请重新安装 / 重启插件行或重启 DSH，让 Host 重新读取 manifest；旧页面刷新后才会拿到新的 `dist/client.js`。
>
> 更新源码并 `pnpm build` 后，正在运行的 DSH Host 不会自动重新载入新模块（特别是 Desktop）：若看到「Host 路由不存在（404）」，请到 **插件** 页面重新启用「学习教程」这一行，或重启 DSH。重新启用后点页面上的「重试」即可；不需要创建学习库目录。

### 统一学习库与 Course Pack v1（M0）

学习库默认位于 `$DSH_HOME/data/learning-tutor/<profileName>/`，按 profile 分目录；开发/测试可用 `DSH_LEARNING_TUTOR_LIBRARY_DIR` 覆盖。

```text
<library>/
  courses/
    <courseId>/
      course.json
      lessons/
        <lessonId>/
          README.md          # content 指向的讲义
          examples/…         # examples 列出的参考文件
```

`course.json` 是最小 Course Pack v1：必需 `schemaVersion: 1`、`id`、`title`、`lessons`（每课 `id`、`title`、`content`）；可选 `goal`、`summary`、`locale`、`technicalContext`（language / dependencies / conventions）、`provenance`（origin: generated / legacy-import / external-import），以及每课的 `examples`、`dependsOn`、`deliverables`。课程和课时 ID 为稳定的 lowercase kebab-case；课时顺序取 `lessons` 数组顺序，文件路径相对本课目录。

用仓库 fixture 试玩：

```bash
export DSH_LEARNING_TUTOR_LIBRARY_DIR="$PWD/tests/fixtures/library"
```

旧版 `01_`…`10_` 编号目录不再是阅读运行时数据源：首页「导入旧版课程」先显示预览（课数、参考文件数、警告），确认后**复制**为 `legacy-import` 来源的 Course Pack；重复导入会分配新的课程 ID 作为副本。预览返回内容指纹 `previewToken`，确认必须带回；来源变化时会拒绝导入并要求重新预览。`DSH_LEARNING_TUTOR_LESSONS_DIR` 可指向旧目录做本地检查。旧版目录结构为每课 `README.md` + 同层顶层 `.py` 文件。

`dependsOn` 只能依赖 `lessons` 数组中排在前面的课时。读取时某个 `examples` 文件缺失只会产生 warning 并保留该课其他内容；导入与发布走 strict 校验。课程包限制 200 课、300 个引用文件、单文件 1 MiB、合计 20 MiB。

### 课程作者（M1.2 全量草稿与保存入学习库）

在学习库首页的目标输入框填写学习目标（可附学习基础/教学方式等轻量偏好），或继续在主会话输入类似“请为我设计一门 3 节 Python/NumPy Embedding 实践教程”的目标即可。插件入口由 owner-only `POST /dsh-learning-tutor/author/start` 创建新的课程作者会话并投递目标，仍走原有 `course_*` 工具与确认流程。模型可自动加载 `course-author` Skill，调用 `course_create_draft` → `course_save_outline`；这次回合只保存大纲并提示用户去插件页面查看。

```text
<library>/.drafts/<draftId>/
  draft.json               # revision、确认状态、时间、metrics 的唯一事实来源
  outline.json             # 供查看的大纲快照
  sources.json
  lessons/<lessonId>/
    README.md
    examples/…
    handoff.json           # 本课已教内容、术语、函数、变量、练习、限制与下一课前提
```

用户在学习库草稿卡点击「确认大纲」后，owner-only 的 `POST /dsh-learning-tutor/author/confirm` 会记录 `confirmedRevision`，再通过 DSH 的 `sessionController.prompt` 给绑定会话排队一条带 `draftId`、`revision`、`requestId` 的续作消息。收到消息的 Agent 直接调用 `course_claim_first_lesson`（返回当前 outline）→ `course_write_first_lesson`。生成活跃时，学习库只轮询轻量 `GET /dsh-learning-tutor/author/status`；版本变化时才拉取只含草稿的 `GET /dsh-learning-tutor/author/drafts`，不重新读取正式课程。生成失败可点「继续生成」；若原会话失效或长时间无响应，可点「新建会话继续」让 Host 创建新的 Course Author 会话，从同一草稿和确认继续。旧 requestId、attemptId 的迟到提交会被 Host 拒绝。

第一课只通过 M0 校验与内容静态检查后，才出现在学习库草稿卡的首课预览中；此时状态为 `first_lesson_review`，尚未进入正式 `courses/`。用户看过首课后，owner-only 的 `POST /dsh-learning-tutor/author/generate-remaining` 会让绑定会话开始剩余课程：Agent 用 `course_claim_next_lesson` 认领唯一下一课（返回大纲、目标、`attemptId` 以及直接依赖课与上一课的 `handoff`），写完后用 `course_write_next_lesson` 提交。Host 按大纲顺序逐课校验并原子落盘；某一课无效不会写入文件，已完成的课时保留，续跑只从下一课继续。生成剩余课程期间状态为 `generating_remaining`，草稿卡按真实 Host 台账逐课显示等待生成 / 生成中 / 已完成 / 失败待重试，并提供「停止生成」：owner-only `POST /dsh-learning-tutor/author/stop` 会清空当前 request/attempt 并进入 `paused`，旧任务迟到的 claim/write 被拒绝，已完成课时保留，可再次「继续生成」从未完成课时恢复。每课首次校验失败后由 Host 强制限制最多自动修复重提交 2 次（共 3 次提交），超过返回 `retry-limit-reached`，必须由用户手动重试。每课完成后可在 `preview-<draftId>` 的只读预览中阅读已生成课时。

首课预览与后续生成之间可用「调整教学方式」输入自然语言反馈（例如“数学推导太难了，增加直观解释”）。owner-only `POST /dsh-learning-tutor/author/style` 将其保存为课程级 `styleNotes`，不改变 revision、确认或已生成课时；续作提示与 `course_claim_next_lesson` 的返回都会携带该风格约定，要求作者在后续课时遵守。质量方面新增只读工具 `course_validate_draft`，返回确定性的 G0（结构与安全）、G1（教学完整性）、G2（静态技术一致性，不运行代码）、G3（依赖与 handoff 连续性）、G4（可保存状态）报告；每个已保存课时的字节数、示例数、尝试次数与可观测耗时写入 `draft.json` 的 `metrics.lessonMetrics`。

全部课时完成后草稿进入 `course_review`。用户预览确认后点击「保存到学习库」，owner-only 的 `POST /dsh-learning-tutor/author/publish`（必须 `confirm: true`）会重新读取并严格校验草稿中的每课文件、示例与 handoff，再构造 Course Pack v1：`course.json` 的 `provenance` 记录 `generated`、`promptVersion` 与草稿 ID；只发布通过校验的完整课程。发布先写入草稿目录内的临时区并严格加载校验，再原子重命名为 `courses/<courseId>/`；同名课程已存在时分配后缀，不覆盖已有课程。任何失败都保留 `course_review` 草稿且不污染正式学习库；成功后状态变为 `published`，正式课程立即出现在学习库。`handoff.json` 留在草稿中，不复制进正式课程。

代码仅做静态/结构校验，**不会自动运行**，也没有独立模型审校；Token 使用数据不能从工具上下文取得（字段为 null）。M1.1 的历史验收见 [M1.1 实施报告](docs/M1.1_IMPLEMENTATION_REPORT.md)；M1.2 本轮交付与自动化验证见 [M1.2 实施报告](docs/M1.2_IMPLEMENTATION_REPORT.md)。

课程作者专用 preset 由 `cordis.patch.yml` 的 `preset-course-author` 行装配，使用课程作者 persona、Skill 工具、提问工具、官方文档查询与压缩插件；它未挂载标准模式的 Shell / 文件编辑插件。DSH 共享工具（例如 `cua_run_code`）仍可能出现在工具表里，Host 的 owner 校验、revision 校验和 path 边界才是最终写入边界。

## 使用方式

1. 点击左侧导航的 **学习教程**。
2. 在学习库首页选择课程和课时，或从右侧栏的 **学习教程** 标签页进入。
3. 选中讲义文字或代码，点击浮出的 **问助教**；问题会进入该课程独立的 `learning-tutor` 会话，由助教结合当前课程局部上下文回答。
4. 在讲义右侧打开 **AI 助教** 抽屉，可以恢复该课程已有学习对话并继续追问；右栏与全宽入口共用同一学习会话。
5. 选中讲义或代码文字后点击工具栏的 **记到笔记**，或在顶栏点 **笔记** 打开笔记中心新建 / 搜索 / 编辑 / 删除个人笔记；从课时打开笔记中心新建的笔记可选择关联当前课时。

全宽学习页和右侧栏标签共用同一个 `LessonReader`。全宽页通过当前选中的 DSH 会话桥接 `useChat` / `useInput` / `inputActions`，所以两种入口都能向真实会话提问。

## 开发

```bash
pnpm install
pnpm dev            # 并行监听 Host tsc 与 Vite client 构建
pnpm build          # Host -> dist/host，Client -> dist/client.js
pnpm typecheck      # Client / Host / 配置文件三套 tsconfig
pnpm lint
pnpm test           # Vitest：Host、Markdown、store 与 DOM 交互测试
pnpm visual:check   # 系统 Chrome + CDP 几何/截图检查（1440/820/640/480/360，浅/深主题）
pnpm check:package  # 校验 manifest、patch、locale、图标与构建产物
pnpm build && pnpm check:runtime  # 无头 Chrome 端到端检查 Python 运行时、NumPy、沙箱与 CSP
pnpm check          # typecheck + lint + test + build + package check + runtime check
```

- `pnpm dev` 只做监听构建，不启动替代的 Web 服务器；页面仍由已安装的 DSH 提供，客户端变更通过 DSH 的 HMR 或刷新页面生效。
- Host 学习库目录优先由 Host 的 `ctx.profileContext`（`name` / `home`）解析为 `<home>/data/learning-tutor/<name>/`；仅在两者同时存在时回退 `DSH_HOME` + `DSH_PROFILE`，**没有默认 profile**，无法确认时拒绝而不是写共享 default。开发/测试用 `DSH_LEARNING_TUTOR_LIBRARY_DIR=/absolute/path/to/library` 覆盖；旧版目录用 `DSH_LEARNING_TUTOR_LESSONS_DIR` 覆盖。测试分别使用 `tests/fixtures/library` 与 `tests/fixtures/sample-course`，不依赖个人 Desktop。
- 构建后的 `dist/client.js` 先由 Vite 输出为 CommonJS 包，再由仓库自己的 Rollup banner/footer 包进 DSH 的 `window.__ModuleLoader__.load({ id, factory })`。React、React DOM 和 JSX runtime 使用 DSH 共享基线，其余依赖全部打包；外部请求只允许这四个基线 id。
- CSS 以 `?inline` 文本随 bundle 注入，KaTeX 的 woff2 字体与 Material Symbols SVG 都在构建时内联，没有远程资源。
- `dist/` 是生成目录，已在 `.gitignore` 中忽略。发布到 npm 或通过 git 安装时，`prepare` 会构建；本地目录安装前请先运行 `pnpm build`。

### 源码布局

先看 [架构总览与接入条件](docs/ARCHITECTURE.md)。

```text
src/
  host/
    index.ts               Cordis Host 入口：library / version / preview / import 路由
    runtime-assets.ts      精确白名单的只读运行时资源路由（Pyodide/NumPy/桥接/Worker）
    course-pack.ts         Course Pack v1 校验与课程文件加载
    library.ts             统一学习库根目录、扫描与版本指纹
    import-legacy.ts       旧版目录识别、预览、复制导入
    lessons.ts             旧版编号目录读取器（仅导入预览时使用）
    author.ts              M1.1 草稿状态机、校验、文件结构与首课预览视图
    notes.ts               个人笔记文件存储、搜索、revision 校验与原子写入
    course-author.ts       course_* 工具与 runtime Skill 注册
  shared/
    constants.ts           包名、路由、slot id、助教标记
    types.ts               LibrarySnapshot / Course Pack 等共享类型
  client/
    main.ts                __ModuleLoader__ 的 apply / inject 导出
    apply.ts               locale、样式、左侧栏、main 与右侧栏注册
    components/            Topbar / Catalog / AuthorDrafts / LessonMarkdown / CodePanel / TutorDrawer / NotesCenter...
                           PracticeEditor（不可变练习副本、运行/停止/重置与输出）
    store/                 Zustand workspace store 与 context
    lib/                   Markdown、tutor prompt、clipboard、selection、python-runtime、practice-execution、notes API
    i18n/                  注册用的中英文字典与 React context
    styles/                tokens / shell / markdown / tutor / responsive / notes
tests/
  host/                    Host 路由与课程读取测试
  client/                  Markdown、tutor、store 与 DOM 交互测试
  runtime/                 runtime-check 的浏览器运行时 harness 入口
  fixtures/library/        Course Pack v1 样例学习库
  fixtures/sample-course/  旧版目录样例（导入测试）
scripts/
  check-package.mjs        manifest 与构建产物契约检查
  runtime-check.mjs        无头 Chrome 运行时/沙箱/CSP 端到端检查（缺 Chrome 时跳过）
  visual-check.mjs         视觉/几何自动检查（Vite harness + 系统 Chrome CDP）
  clean.mjs               清理 dist
  dev.mjs                 Host + Client 监听构建
skills/course-author/      Course Author Skill（独立、带版本标识的提示词）
docs/
  design/                 产品交互动线讨论稿
  images/                 README 截图
  PRODUCT_PLAN_FOR_REVIEW.md
  PYTHON_RUNTIME.md        浏览器 Python 沙箱边界、限制、路由与编辑器集成契约
package.json               exports、dsh manifest、脚本与依赖
vite.config.ts             Vite 6 / DSH module loader 包装
cordis.patch.yml           DSH bundle patch
locale/{zh,en}.json        插件展示元数据
icon.svg                   插件图标
runtime/                   随包内置的 Pyodide 0.27.7 + NumPy 2.0.2 资源、校验和与桥接/Worker
```

### 代码约定

- DSH 服务只在 `src/client/components/LessonReader.tsx` 与 `apply.tsx` 的边界接触；组件本身通过 `I18nProvider` / `WorkspaceProvider` 取依赖。改插槽注册时，核对 `sidebar.panellist`、`main` 与右侧栏三个 slot 的现有契约。
- 状态变更放在 `src/client/store/workspace.ts` 的 action 中；不要在多个组件里各存一份 `view` / `lessonId`。会话的 chat / input 快照仍通过 `useChat` / `useInput` 注入，store 不保存宿主对象。
- UI 原语优先用 Radix；图标只用 `Icon` 组件里的 Material Symbols 名称，不在组件内散落 SVG path。
- Markdown 都走 `LessonMarkdown`；新增块类型应改变 rehype/remark 插件或 `components` 映射，不要重新引入第二套手写解析器。
- 用户可见文案同时更新 `src/client/i18n/dictionaries.ts` 与 `locale/{zh,en}.json`。
- 不引入远程字体、CDN 或远程脚本；Node 内置模块只允许出现在 Host 侧。

更多协作约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 数据与隐私

- 个人笔记由 Host 写入 `$DSH_HOME/data/learning-tutor/<profileName>/notes/<noteId>.json`（与 `courses/` 同属 profile 学习库根目录但互不读写），按 profile 隔离；不写入课程源文件，插件更新不会清空笔记。每条笔记含 `schemaVersion: 1`、revision 与可选 `courseId`/`lessonId`/`source` 元数据；编辑与删除必须带 `expectedRevision`，冲突返回 409。
- 学习库读取 `$DSH_HOME/data/learning-tutor/<profileName>/courses/` 下的 Course Pack v1；`provenance.source` 只记录来源标签，不写入个人绝对路径。阅读记录（仅正式课程实际打开过的课时）保存在浏览器 localStorage 的 `dsh.learning-tutor.reading.v1`，按 profileKey 隔离，供「继续学习」使用，不上传。课程创建待恢复状态保存在 localStorage 的 `dsh.learning-tutor.goalStart.v1`（按 profileKey 隔离，只含目标/偏好/请求与 session 标识，不含模型输出）；Host 幂等账本位于 `<library>/.author-start-requests/`，不进入 `courses/`。
- 旧版目录（默认 `~/Desktop/learn-embedding`）只在用户点「导入旧版课程」时读取并预览；导入是复制，不修改原目录。
- Host 路由都必须已登录同源 Peer：GET `/dsh-learning-tutor/library.json`、GET `/dsh-learning-tutor/library/version`、GET `/dsh-learning-tutor/import/preview`、GET `/dsh-learning-tutor/notes.json`（支持 `q` 搜索）、POST `/dsh-learning-tutor/notes`（仅 owner Peer：`action` 为 `create` / `update` / `delete`），POST `/dsh-learning-tutor/import`（仅 owner Peer、`confirm:true`），M1 的 owner-only POST `/dsh-learning-tutor/author/start`（从学习库首页目标创建课程作者会话；要求 `clientRequestId`，同 profile 幂等去重）、`/dsh-learning-tutor/author/confirm`、`/author/continue`、`/author/rebind`、`/author/generate-remaining`、`/author/publish`（保存必须 `confirm:true`），以及同源认证的 GET `/dsh-learning-tutor/author/status`、`/author/drafts`。`/author/continue` 会按草稿阶段续跑第一课或剩余课程；`/author/rebind` 也适用于两个阶段。草稿正文由 Host 工具路由写入 `.drafts/`；浏览器半边不访问其它数据源、不联网。
- AI 面板使用独立 `learning-tutor` 会话（不是当前主会话）：按 `profileKey::courseId` 映射，首次发送时懒创建，切换/返回课程恢复原学习对话；不向主会话或课程作者会话发送学习问题，也不调用额外模型。
- 每个提问带 `【学习教程助教】` 标记与预算化局部上下文（当前章节/所选段落/函数定义等）；AI 抽屉仅展示该独立学习会话的线程。取消/停止只对 plugins 独占且可证明归属的生成会话生效，否则安全暂停。

## 行为说明与限制

- 个人笔记 MVP 目前覆盖独立笔记中心和讲义 / 代码划选摘录；已有本地 `lr.notes.v1.*` 标注、助教回答一键转笔记、运行结果摘录、Markdown 预览 / 导出与整理复习稿尚未接入，留待后续。笔记搜索在客户端对当前 profile 已加载笔记做大小写不敏感匹配，Host 的 `GET /notes.json?q=` 同样支持搜索。
- M1.2 支持已确认大纲 → 第一课预览 → 调整教学方式 → 顺序生成剩余课程草稿（逐课状态、停止/恢复、Host 有限重试）→ 只读 G0–G4 质量检查 → 完整草稿预览 → owner 保存到学习库。仍是草稿阶段的生成：没有 Mermaid 渲染、自动执行代码、独立模型审校、自动评分、已发布课程编辑/版本树、进度统计、后台队列或外部 ZIP 导入。保存后的课程是普通 Course Pack v1；再次生成同名课程会分配新课程 ID，不覆盖旧课程。教学方式反馈只固化风格约定并作用于之后生成的课时，不自动重写首课；如需重写首课需重新确认后重新生成草稿。「停止生成」使 Host 立即拒绝该任务后续提交，但不能撤回已进入 DSH 会话队列的模型调用，因此仍可能短暂看到会话继续输出后收到工具拒绝。同一绑定会话内的 transcript 还会累积历史工具响应；Host 只能控制自己返回的紧凑上下文（大纲、当前课目标、风格约定、相关 handoff），不能隔离 DSH 自身的会话历史，显式「新建会话继续」可切换到干净会话。离开页面后草稿和已完成课时会保留；重新加载可读取。生成活跃时只轮询轻量 `/author/status`，版本变化后才拉取草稿快照，不重读正式课程。失败时可用「继续生成」续跑当前阶段，或用「新建会话继续」让 Host 在用户主动点击后创建新的 Course Author 会话；已生成课时不丢失，旧 requestId/attemptId 的迟到提交仍被拒绝。
- 学习库只读取已校验的 Course Pack v1；单门课程损坏会被隔离为警告，其余课程仍可阅读。
- 发问前检查 DSH 输入状态：必须处于可输入状态、无草稿、无附件；否则提示，不覆盖用户草稿。引用通过 DSH 原有输入动作发送，有提交锁避免重复发送。
- 若宿主未提供 `useChat` / `useInput` 标准能力，AI 面板会退化为空 / 不可发送状态。
- 全宽页绑定当前选中的会话（`dsh.sessions.current` / `mainView`）；没有可用会话时会显示提示，可先新建会话或点左侧会话返回。
- 课程 / 模式状态保留在学习页或右侧栏标签内存中，刷新或重新打开回到学习库首页。
- 字体声明 `Inter` / `Noto Sans SC` / `JetBrains Mono`；未打包字体，缺失时回退到 DSH 字体变量和系统中文字体。
- 阅读页不会自动执行课程/用户代码；参考代码只读展示。原始 Markdown HTML 先经过白名单清洗；链接不会在宿主内执行。练习副本只在用户显式运行时由浏览器沙箱执行 Python（不使用 Host Python/Shell/Node，不联网、不启用 pip/包下载，时间/输出/代码长度有上限）；练习草稿只保存在当前工作台内存中，刷新后回到课程参考代码，且没有 stdin/持久化文件/任意第三方包。边界、限制与已知残余风险见 [docs/PYTHON_RUNTIME.md](docs/PYTHON_RUNTIME.md)。
- 课程中的图片会按 Markdown 原样加载，来源由课程内容决定；当前阅读器不会主动请求外部资源。

## 产品路线（讨论中）

当前已经落地的是一套阅读工作台。下一步计划把它做成通用学习产品，已确认的方向是：

- **双入口**：插件内的「我想学什么」与主会话里的自然语言指令，共用同一套课程作者能力。
- **先大纲后正文**：AI 先给出课程大纲，用户确认 / 调整后再逐课生成。
- **编程优先**：先做编程课程；后续再扩展到其它主题。
- **统一学习库**：不再读死某个桌面目录；旧版课程与新生成课程都进统一学习库，历史课程通过迁移 / 导入流程进入。

具体交互见 [ROADMAP.md](ROADMAP.md) 与 [`docs/design/`](docs/design/) 的两张讨论稿。完整的目标、决策、协议草案、风险与待审计问题见 [docs/PRODUCT_PLAN_FOR_REVIEW.md](docs/PRODUCT_PLAN_FOR_REVIEW.md)。M0 统一学习库、M1.1 首课预览与 M1.2 剩余课逐课生成/保存到学习库已实现；真实宿主上的 M1.2 多课生成与保存验收仍需按 [M1.2 实施报告](docs/M1.2_IMPLEMENTATION_REPORT.md) 的说明补做。

## License

[MIT](LICENSE) © 2026 JXY001A

---

## English summary

**dsh-learning-tutor** is an early-stage DeepSeek Harness plugin: a full-width learning workspace opened from the left sidebar, plus an optional right-sidebar tab. 0.2.0 moves it to a standard TypeScript + React + Vite 6 project with Radix UI primitives, a Zustand workspace store, Material Symbols Outlined icons, and `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex` + KaTeX for notes and formulas. It reads Course Pack v1 courses from the profile-scoped unified library (`$DSH_HOME/data/learning-tutor/<profileName>/courses/`), supports variable lesson counts, multilingual reference files, a minimal library home and legacy copy-import preview, and turns selected text or code into quoted questions sent to the current DSH session. A read-only reference code panel can open an in-memory practice copy with explicit Run/Stop/Reset; Python runs only inside a browser sandbox built from vendored Pyodide 0.27.7 + NumPy 2.0.2 assets (sandboxed opaque-origin iframe, strict CSP, one-shot worker, no network/host execution, bounded time and output) and never modifies course files. See [docs/PYTHON_RUNTIME.md](docs/PYTHON_RUNTIME.md).

M1.1 added a `course-author` Skill and specialized Agent preset, owner-confirmed outline drafts, first-lesson generation with host validation, and preview through the existing Reader. M1.2 extends the same draft ledger: after the first-lesson preview the owner can request the remaining lessons, the Agent claims and writes them one at a time with relevant handoffs, and the owner can save the fully validated draft atomically into `courses/`. Mermaid, code execution, independent model review, progress tracking and external ZIP import remain future work. Verify with `pnpm check`; package tests use only fixtures.
