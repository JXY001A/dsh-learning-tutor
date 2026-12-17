# dsh-learning-tutor

> 学习教程 · 选中即问 — 一个 DeepSeek Harness 的全宽 AI 学习工作台。

在 DSH 左侧导航点「学习教程」，打开全宽学习页；课程讲义、参考代码、分屏对照、划选提问和 AI 助教都在同一页完成。也可以把它当作右侧边栏标签使用，边聊天边读。

> **当前状态：0.2.0 + M0 统一学习库。** 0.2.0 把原来的单文件 `client.js` 拆成了 TypeScript + React + Vite 6 的源码项目；M0 加入 Course Pack v1、按 profile 分目录的统一学习库、旧版课程预览与复制导入、动态 Reader 与最小学习库首页。AI 课程生成尚未实现，见 [ROADMAP.md](ROADMAP.md)。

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
- **学习库首页（M0）**：展示每个课程的目标、来源、课时与参考文件数量；课程下直接列课时。
- **统一学习库（M0）**：读取 `DSH_HOME/data/learning-tutor/<profileName>/courses/` 下的 Course Pack v1；课程与课时的稳定 ID、可变课时数、任意语言参考代码。
- **旧版导入（M0）**：学习库首页的「导入旧版课程」先展示预览，确认后才能复制为 Course Pack；不会修改原目录。
- **阅读工作台**：52px 顶栏、可折叠章节目录、Markdown 讲义、参考代码、可拖动分屏对照。
- **选中即问**：在讲义或代码中划选文本，浮出「问助教 / 复制」；点击「问助教」会把引用与问题送入当前 DSH 会话。
- **AI 助教抽屉**：展示当前会话中由本插件发起的真实提问、流式回答和追问；提示词带 `【学习教程助教】` 标记以区分普通对话。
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

## 使用方式

1. 点击左侧导航的 **学习教程**。
2. 在学习库首页选择课程和课时，或从右侧栏的 **学习教程** 标签页进入。
3. 选中讲义文字或代码，点击浮出的 **问助教**；问题会进入当前 DSH 会话的输入队列，由会话里的真实助教回答。
4. 在讲义右侧打开 **AI 助教** 抽屉，可以看到本插件发出的问题和回答；也可以直接继续追问。

全宽学习页和右侧栏标签共用同一个 `LessonReader`。全宽页通过当前选中的 DSH 会话桥接 `useChat` / `useInput` / `inputActions`，所以两种入口都能向真实会话提问。

## 开发

```bash
pnpm install
pnpm dev            # 并行监听 Host tsc 与 Vite client 构建
pnpm build          # Host -> dist/host，Client -> dist/client.js
pnpm typecheck      # Client / Host / 配置文件三套 tsconfig
pnpm lint
pnpm test           # Vitest：Host、Markdown、store 与 DOM 交互测试
pnpm check:package  # 校验 manifest、patch、locale、图标与构建产物
pnpm check          # typecheck + lint + test + build + package check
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
    course-pack.ts         Course Pack v1 校验与课程文件加载
    library.ts             统一学习库根目录、扫描与版本指纹
    import-legacy.ts       旧版目录识别、预览、复制导入
    lessons.ts             旧版编号目录读取器（仅导入预览时使用）
  shared/
    constants.ts           包名、路由、slot id、助教标记
    types.ts               LibrarySnapshot / Course Pack 等共享类型
  client/
    main.ts                __ModuleLoader__ 的 apply / inject 导出
    apply.ts               locale、样式、左侧栏、main 与右侧栏注册
    components/            Topbar / Catalog / LessonMarkdown / CodePanel / TutorDrawer...
    store/                 Zustand workspace store 与 context
    lib/                   Markdown、tutor prompt、clipboard、selection 工具
    i18n/                  注册用的中英文字典与 React context
    styles/                tokens / shell / markdown / tutor / responsive
tests/
  host/                    Host 路由与课程读取测试
  client/                  Markdown、tutor、store 与 DOM 交互测试
  fixtures/library/        Course Pack v1 样例学习库
  fixtures/sample-course/  旧版目录样例（导入测试）
scripts/
  check-package.mjs        manifest 与构建产物契约检查
  clean.mjs               清理 dist
  dev.mjs                 Host + Client 监听构建
docs/
  design/                 产品交互动线讨论稿
  images/                 README 截图
  PRODUCT_PLAN_FOR_REVIEW.md
package.json               exports、dsh manifest、脚本与依赖
vite.config.ts             Vite 6 / DSH module loader 包装
cordis.patch.yml           DSH bundle patch
locale/{zh,en}.json        插件展示元数据
icon.svg                   插件图标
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

- 学习库读取 `$DSH_HOME/data/learning-tutor/<profileName>/courses/` 下的 Course Pack v1；`provenance.source` 只记录来源标签，不写入个人绝对路径。
- 旧版目录（默认 `~/Desktop/learn-embedding`）只在用户点「导入旧版课程」时读取并预览；导入是复制，不修改原目录。
- Host 路由都必须已登录同源 Peer：GET `/dsh-learning-tutor/library.json`、GET `/dsh-learning-tutor/library/version`、GET `/dsh-learning-tutor/import/preview`，以及 POST `/dsh-learning-tutor/import`（仅 owner Peer、`confirm:true`）。浏览器半边不访问其它数据源、不联网。
- AI 面板不建立独立会话，也不调用额外模型；它读取当前会话已有消息，并通过现有输入动作让助教在当前会话回答。
- 插件发出的提问带可见标记 `【学习教程助教】`；AI 抽屉只展示带该标记的提问及其后连续的助手正文。在主聊天里直接发送的消息不会进入该抽屉。

## 行为说明与限制

- 当前版本不是课程生成器：没有 AI 生成、课程作者 Agent、Mermaid 渲染、学习进度、外部 ZIP 导入或正式课程编辑/删除。
- 学习库只读取已校验的 Course Pack v1；单门课程损坏会被隔离为警告，其余课程仍可阅读。
- 发问前检查 DSH 输入状态：必须处于可输入状态、无草稿、无附件；否则提示，不覆盖用户草稿。引用通过 DSH 原有输入动作发送，有提交锁避免重复发送。
- 若宿主未提供 `useChat` / `useInput` 标准能力，AI 面板会退化为空 / 不可发送状态。
- 全宽页绑定当前选中的会话（`dsh.sessions.current` / `mainView`）；没有可用会话时会显示提示，可先新建会话或点左侧会话返回。
- 课程 / 模式状态保留在学习页或右侧栏标签内存中，刷新或重新打开回到学习库首页。
- 字体声明 `Inter` / `Noto Sans SC` / `JetBrains Mono`；未打包字体，缺失时回退到 DSH 字体变量和系统中文字体。
- 页面不执行生成内容中的代码；参考代码只读展示。原始 Markdown HTML 先经过白名单清洗；链接不会在宿主内执行。
- 课程中的图片会按 Markdown 原样加载，来源由课程内容决定；当前阅读器不会主动请求外部资源。

## 产品路线（讨论中）

当前已经落地的是一套阅读工作台。下一步计划把它做成通用学习产品，已确认的方向是：

- **双入口**：插件内的「我想学什么」与主会话里的自然语言指令，共用同一套课程作者能力。
- **先大纲后正文**：AI 先给出课程大纲，用户确认 / 调整后再逐课生成。
- **编程优先**：先做编程课程；后续再扩展到其它主题。
- **统一学习库**：不再读死某个桌面目录；旧版课程与新生成课程都进统一学习库，历史课程通过迁移 / 导入流程进入。

具体交互见 [ROADMAP.md](ROADMAP.md) 与 [`docs/design/`](docs/design/) 的两张讨论稿。完整的目标、决策、协议草案、风险与待审计问题见 [docs/PRODUCT_PLAN_FOR_REVIEW.md](docs/PRODUCT_PLAN_FOR_REVIEW.md)。M0 统一学习库已实现；课程生成 / 课程作者 Agent 仍未实现。

## License

[MIT](LICENSE) © 2026 JXY001A

---

## English summary

**dsh-learning-tutor** is an early-stage DeepSeek Harness plugin: a full-width learning workspace opened from the left sidebar, plus an optional right-sidebar tab. 0.2.0 moves it to a standard TypeScript + React + Vite 6 project with Radix UI primitives, a Zustand workspace store, Material Symbols Outlined icons, and `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex` + KaTeX for notes and formulas. It reads Course Pack v1 courses from the profile-scoped unified library (`$DSH_HOME/data/learning-tutor/<profileName>/courses/`), supports variable lesson counts, multilingual reference files, a minimal library home and legacy copy-import preview, and turns selected text or code into quoted questions sent to the current DSH session.

Course authoring prompts, guided generation, Mermaid, progress tracking and external ZIP import are planned and not implemented yet. Verify with `pnpm check`; package tests use only `tests/fixtures/library` and `tests/fixtures/sample-course`.