# dsh-learning-tutor

> 学习教程 · 选中即问 — 一个 DeepSeek Harness 的全宽 AI 学习工作台。

在 DSH 左侧导航点「学习教程」，打开全宽学习页；课程讲义、参考代码、分屏对照、划选提问和 AI 助教都在同一页完成。也可以把它当作右侧边栏标签使用，边聊天边读。

> **当前状态：早期原型（0.1.0）。** 已有能力是一套 Stitch 风格的学习工作台 + 本地课程阅读器。课程目前仍从固定的 `~/Desktop/learn-embedding` 读取。规划中的「通用课程库、课程生成、历史课程导入」见 [ROADMAP.md](ROADMAP.md)。

**当前实现代码：** [`client.js`](client.js)（浏览器端学习工作台、阅读器、AI 抽屉与练习编辑器）、[`index.js`](index.js)（Host 只读课程路由）、[`scripts/check.mjs`](scripts/check.mjs)（自检）、[`tests/fixtures/sample-course`](tests/fixtures/sample-course)（自检样例）。包入口与 DSH 配置见 [`package.json`](package.json) 和 [`cordis.patch.yml`](cordis.patch.yml)。

![课程总览与全宽学习工作台](docs/images/overview.jpg)

## 现在能做什么

- **左侧一级入口**：`学习教程` 与「插件」「自动化任务」「上下文洞察」并列；点击后占据主区域，保留左侧导航。右侧栏原标签页继续可用。
- **课程总览**：从本地编号课程目录生成总览；显示课名、摘要、参考代码数量。
- **阅读工作台**：52px 顶栏、可折叠章节目录、Markdown 讲义、参考代码、可拖动分屏对照。
- **Python 练习副本**：从参考代码打开独立可编辑副本，显示行号并提供运行 / 停止 / 重置与 stdout / stderr / 状态区域；原始课程文件保持只读。
- **选中即问**：在讲义或代码中划选文本，浮出「问助教 / 复制」；点击「问助教」会把引用与问题送入当前 DSH 会话。
- **AI 助教抽屉**：展示当前会话中由本插件发起的真实提问、流式回答和追问；提示词带 `【学习教程助教】` 标记以区分普通对话。
- **主题**：跟随 DSH 的浅色 / 深色主题信号，不改宿主主题。

## 安装

环境：DeepSeek Harness 0.3.0-rc.3（`engines.dsh: ^0.3.0-rc.3`）。

这是一个 **DSH 本地 bundle**，不需要构建或额外 npm 依赖。

1. 打开 DSH 的 **插件** 页面。
2. 选择 **添加插件 / 安装第三方插件**。
3. 填入本仓库地址：
   `https://github.com/JXY001A/dsh-learning-tutor`
   或本地绝对路径。
4. 安装后启用，左侧导航就会出现 **学习教程**。

也可以用本地路径开发安装：

```bash
git clone https://github.com/JXY001A/dsh-learning-tutor.git
# 然后在 DSH 插件页添加这个目录的绝对路径
```

> 首次安装后如果没看到入口，刷新页面；还没出现在左侧导航时，也可以打开一个会话，从右侧栏的「学习教程」标签进入。

### 当前课程目录格式

当前版本仍是一个固定目录的阅读器原型：

```text
~/Desktop/learn-embedding/
  01_lesson-slug/
    README.md            # 课名取 H1；正文是 Markdown
    example.py           # 可选：同层参考代码
  02_another-lesson/
    README.md
  ...
```

- 顶层目录按 `01_` … `10_` 编号（可以有缺口，不一定正好十课）。
- 参考代码读取每课同层的 `.py` 文件；当前只支持 Python 参考文件。
- 讲义支持标题、段落、列表、引用、分隔线、行内代码、代码块、`<details>` 折叠答案以及轻量表格 / 公式。
- 快速试玩：把仓库里的 fixture 复制过去即可。

```bash
mkdir -p ~/Desktop/learn-embedding
cp -R tests/fixtures/sample-course/* ~/Desktop/learn-embedding/
```

然后把 `~/Desktop/learn-embedding` 里的目录换成你自己的课程。当前路径和编号规则会在「通用课程库」中替换，见 [ROADMAP.md](ROADMAP.md)。

## 使用方式

1. 点击左侧导航的 **学习教程**。
2. 在课程总览选择一课，或从右侧栏的 **学习教程** 标签页进入。
3. 选中讲义文字或代码，点击浮出的 **问助教**；问题会进入当前 DSH 会话的输入队列，由会话里的真实助教回答。
4. 在讲义右侧打开 **AI 助教** 抽屉，可以看到本插件发出的问题和回答；也可以直接继续追问。

全宽学习页和右侧栏标签是同一个 `LessonReader`；全宽页通过当前选中的 DSH 会话桥接 `useChat` / `useInput` / `inputActions`，所以两种入口都能向真实会话提问。

## 数据与隐私

- 当前版本只读取 `~/Desktop/learn-embedding/` 下编号为 `01_`…`10_` 的目录。
- 只读取每课 `README.md` 和同层 `.py` 文件；不进入子目录，不读取 `.pt` / `.npy` 等数据文件，不修改原文件。
- 练习编辑器只保留当前工作台内存中的草稿，不写回课程文件；项目目前没有适合的草稿持久化抽象。
- 练习运行不由插件执行。`Run` 通过可选 `execution` 注入接口调用外部 runner，未连接 runner 时按钮禁用。
- Host 半边只注册一个需要已登录 Peer 的同源只读 GET 路由：`/dsh-learning-tutor/lessons.json`。浏览器半边不访问其它数据源、不联网。
- AI 面板不建立独立会话，也不调用额外模型；它读取当前会话已有消息，并通过现有输入动作让助教在当前会话回答。
- 插件发出的提问带可见标记 `【学习教程助教】`；AI 抽屉只展示带该标记的提问及其后连续的助手正文。在主聊天里直接发送的消息不会进入该抽屉。

## 行为说明与限制

- 当前版本是**课程阅读器原型**，不是通用课程生成器；数据目录写死在桌面路径、课程数上限 10、参考代码只支持 `.py`。
- 发问前检查 DSH 输入状态：必须处于可输入状态、无草稿、无附件；否则提示，不覆盖用户草稿。引用通过 DSH 原有输入动作发送，有提交锁避免重复发送。
- 若宿主未提供 `useChat` / `useInput` 标准能力，AI 面板会退化为空 / 不可发送状态。
- 全宽页绑定当前选中的会话（`dsh.sessions.current` / `mainView`）；没有可用会话时会显示提示，可先新建会话或点左侧会话返回。
- 课程 / 模式状态保留在学习页或右侧栏标签内存中，刷新或重新打开回到课程总览。
- 字体声明 `Inter` / `Noto Sans SC` / `JetBrains Mono`；未打包字体，缺失时回退到 DSH 字体变量和系统中文字体。
- 参考代码只读展示；练习编辑器只修改独立副本，不会自行执行代码。只有显式注入的 runner 能接收运行请求。
- Runner 接口为 `execution.run(code, { language: 'python', signal })`，返回 `{ stdout: string, stderr: string, status: string | number }`；停止操作会 abort 该 signal。接入方需在页面 slot props 上提供该 `execution` 对象。
- 练习副本目前仅在当前工作台生命周期内保留；离开或刷新页面会丢失，尚未接入持久化。
- 章节内容仅作为可读 Markdown 展示；链接不会被执行。

## 开发

```bash
node --check index.js
node --check client.js
node scripts/check.mjs        # 或 npm test；包含练习编辑器交互测试
```

`scripts/check.mjs` 使用 `tests/fixtures/sample-course`，不依赖个人 Desktop 内容，也不需要安装依赖；GitHub Actions 中的 `check` 会运行同一脚本。

- 运行时没有构建步骤：`client.js` 是一个单文件 React 客户端模块（无 JSX、无 Tailwind、无远程资源），由 DSH 浏览器模块加载器直接加载。
- 开发时可设置 `DSH_LEARNING_TUTOR_LESSONS_DIR=/absolute/path/to/course` 覆盖 Host 读取的课程目录（测试脚本会用这个变量指向 fixture）。
- 本地开发安装：在 DSH 插件页添加本项目目录的绝对路径。修改 Host / Client 后，DSH 有 HMR 时会重新组合；必要时重载页面。
- 发布前请同步更新 `locale/zh.json`、`locale/en.json` 和 `README.md`。

更多约定见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 目录结构

```text
index.js              Host 半边：只读课程路由 + Markdown 提取
client.js             浏览器半边：全宽学习页、右侧栏标签、阅读器、AI 抽屉
cordis.patch.yml      DSH bundle patch（插入 Host 插件行）
locale/{zh,en}.json   插件展示元数据
icon.svg              插件图标
scripts/check.mjs     无依赖自检脚本（manifest / patch / Host / fixture）
tests/fixtures/       自检用的最小课程样例
docs/design/          产品交互动线讨论稿（尚未实现）
docs/images/          README 截图
ROADMAP.md            后续方向
```

## 产品路线（讨论中）

当前已经落地的是一套阅读工作台。下一步计划把它做成通用学习产品，已确认的方向是：

- **双入口**：插件内的「我想学什么」与主会话里的自然语言指令，共用同一套课程作者能力。
- **先大纲后正文**：AI 先给出课程大纲，用户确认 / 调整后再逐课生成。
- **编程优先**：先做编程课程；后续再扩展到其它主题。
- **统一学习库**：不再读死某个桌面目录；旧版课程与新生成课程都进统一学习库，历史课程通过迁移 / 导入流程进入。

具体交互见 [ROADMAP.md](ROADMAP.md) 与 [`docs/design/`](docs/design/) 的两张讨论稿。完整的目标、决策、协议草案、风险与待审计问题见 [docs/PRODUCT_PLAN_FOR_REVIEW.md](docs/PRODUCT_PLAN_FOR_REVIEW.md)。设计稿中的「课程生成 / 历史课程导入」目前**尚未实现**，以本 README 上半部分的当前能力为准。

## License

[MIT](LICENSE) © 2026 JXY001A

---

## English summary

**dsh-learning-tutor** is an early-stage DeepSeek Harness plugin: a full-width learning workspace opened from the left sidebar, plus an optional right-sidebar tab. It renders numbered Markdown lessons from `~/Desktop/learn-embedding` (with optional Python reference files), supports a resizable split view and an in-memory practice copy for Python examples, and turns selected text or code into quoted questions sent to the current DSH session. Practice execution requires an injected runner; source examples stay read-only.

A generic unified course library, course authoring prompts, guided generation, and historical-course import are planned and not implemented yet. Current checks are self-contained: `node scripts/check.mjs`.
