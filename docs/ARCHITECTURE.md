# dsh-learning-tutor 架构与接入条件

> 面向想了解「一个 DSH 插件是怎么接进 DSH 的」的读者。以本仓库 0.2.0 的实现为准；DSH 升级后应以当前安装版本的 Slot / Service 契约为准。

![DSH 插件架构总览](architecture.svg)

## 1. 一句话模型

一个 DSH bundle 是**一个 npm 包、一条 Host 插件行、一个浏览器端 Client bundle**：

- **Host（Node / Cordis）** 做数据和权限，例如提供只读 HTTP 资源；
- **Client（浏览器 / React）** 通过 DSH 的 `window.__ModuleLoader__` 加载，注册界面槽位，使用宿主提供的 Slot、Locale 和会话服务；
- **Cordis Loader 的 bundle patch** 决定这个包何时被启用、以什么 id/name 成为一条插件行。

## 2. 总览图

```text
┌──────────────────────────── DeepSeek Harness ────────────────────────────┐
│                                                                         │
│  Host 进程（Node）                         Renderer（React / dsh-app）    │
│  ┌─────────────────────────────┐          ┌─────────────────────────────┐ │
│  │ Cordis Loader               │          │ DSH Shell                   │ │
│  │  ├─ 读取 cordis.patch.yml    │          │  ├─ 左侧导航                │ │
│  │  ├─ 启用插件行               │          │  ├─ main 主面板             │ │
│  │  └─ 启动 Host plugin        │          │  └─ 右侧栏                  │ │
│  │        │                    │          │        │                    │ │
│  │        ▼                    │          │        ▼                    │ │
│  │  ┌───────────────────────┐  │          │  ┌───────────────────────┐  │ │
│  │  │ dsh-learning-tutor    │  │          │  │ Client module loader  │  │ │
│  │  │ Host                  │  │          │  │  __ModuleLoader__.load │  │ │
│  │  │ apply(ctx)            │  │  HTTP    │  │  → factory(require)   │  │ │
│  │  │ inject: webServer     │  │◄─────────┼──┤  → apply(ctx)         │  │ │
│  │  ├─ library / import 路由 │  │ same-    │  ├─ slots + locale       │  │ │
│  │  │ /dsh-learning-tutor/  │  │ origin   │  │ 注册侧栏 / 主面板 / 右栏 │  │ │
│  │  │ library.json          │  │ auth     │  │ 渲染 React 组件          │  │ │
│  │  └──────────┬────────────┘  │          │  └───────────┬───────────┘  │ │
│  │             │ fs.readFile   │          │              │              │ │
│  │             ▼               │          │              ▼              │ │
│  │  $DSH_HOME/data/learning-   │          │  Slot: 主页面 / 右侧栏 / 目录 │ │
│  │  tutor/<profile>/courses    │          │                              │ │
│  └─────────────────────────────┘          └─────────────────────────────┘ │
│                                                                         │
│                    React / ReactDOM / JSX runtime = 共享基线              │
└─────────────────────────────────────────────────────────────────────────┘
```

本插件同时使用 Host 和 Client 两个半边。纯前端插件也可以只有一个空 `apply() {}` 的 Host 行，但通常仍要有这条 Host 行，Client bundle 才会随启用行被 browser loader 识别和加载。

## 3. 两个入口，一套阅读器

Client 一共注册了四个界面座位（slot）：

| 用户看到的位置 | 注册的 slot / 服务 | key / id | 实现 |
| --- | --- | --- | --- |
| 左侧导航「学习教程」 | `sidebar.panellist` | `lesson-reader` | 入口按钮 + Material Symbols 图标 |
| 左侧导航打开的全宽页面 | `main` | `lesson-reader` | `LearningMainPage` → 会话桥 → `LessonReader` |
| 右侧栏 tab 类型 | `sidebarRightTabs.register(...)` | `dsh-learning-tutor:lesson-reader` | 定义 tab 的 `id` / `kind` / 标题 / guide 入口 |
| 右侧栏 tab 内容与标题 | `sidebar.right.pane.tab`、`sidebar.right.pane.tab.title` | 同一个 `TAB_KIND` | `LessonReader` / `LessonTitle` |

左侧入口的 `id` 和 `main` 的 `key` 必须相同（都是 `lesson-reader`），DSH 才会在点击导航后派发到对应的主面板。右侧栏的 tab 类型、内容 slot、标题 slot 必须使用同一个 `kind`。

两个入口最终都渲染 `LessonReader`，但**会话来源不同**：

- 右侧栏 tab 与全宽 `main` 均不再把 DSH 传入的当前会话 `useChat` / `useInput` / `inputActions` 当作学习助教上下文。两者都通过 `LearningMainPage` / `LearningTutorTab` → 同一个 `TutorWorkspace` → `useTutorSession`，按 `profileKey::courseId` 查找或懒创建独立 `learning-tutor` 会话，再 `retain` + `uiSession.bindingSource(reference)` 取真实 chat/input/inputActions；没有主会话/作者历史回退。
- 创建时机：打开课程/切章/仅展开空抽屉不创建；首次真实发送才创建。`retain` 会更新 session 列表（`retainedBy`），恢复 effect 不得依赖该列表，且 attach 要有 in-flight 去重；否则会出现真实 Renderer 无限更新并卡死。mapping/订阅与卡死修复细节见 `m1.3-final-acceptance/SESSION_ISOLATION.md` 与 `INCIDENT_FREEZE.md`。

```text
左侧「学习教程」 → sidebar.panellist(id=lesson-reader)
           └────→ main(key=lesson-reader)
                     └─ LearningMainPage ─┐
右侧栏 tab → sidebar.right.pane.tab(kind=...)  ├─ 同一套 TutorWorkspace/useTutorSession
                     └─ LearningTutorTab ──┘        │
                                                    ├─ profileKey::courseId 映射
                                                    ├─ 独立 learning-tutor 会话（首次真实发送时创建）
                                                    └─ LessonReader / TutorDrawer（局部上下文 + 独立历史）
```

## 4. 数据与交互流

```mermaid
sequenceDiagram
    participant U as 用户
    participant C as Client (React + Zustand)
    participant H as Host 路由
    participant F as 统一学习库
    participant T as 独立学习助教会话 (learning-tutor)

    U->>C: 打开课程
    C->>H: GET /dsh-learning-tutor/library.json
    Note over C,H: credentials: same-origin；auth: required
    H->>F: 校验 Course Pack v1 并读取课时文件
    F-->>H: 文件内容
    H-->>C: LibrarySnapshot JSON（cache-control: no-store）
    C->>C: Zustand 保存 load / lessonId / view
    C->>C: react-markdown + remark-gfm + remark-math + rehype-katex
    U->>C: 在讲义 / 代码中划选文本
    Note over C: 打开课程不 attach；首次真实发送才创建/恢复
    C->>T: sessions.create({agentPreset:"learning-tutor"})（无映射时）
    C->>T: retain(..., {facets:{conversation:true}}) + bindingSource
    C->>T: 构造局部上下文后 inputActions.insertQuote() / submit()
    T-->>C: chat / input observable snapshots（流式 partial 与历史）
    C-->>U: TutorDrawer 展示独立学习会话；主/作者会话不接收学习问题
```

数据职责：

- **Host** 负责校验 Course Pack v1、按课程隔离读取学习库并响应；还提供版本号、旧版导入预览与 owner 确认的复制导入路由。`webServer` 是它唯一声明的 Host service；`ctx.effect` 保证路由随插件销毁而注销。
- **Client** 负责全部渲染和交互；`Zustand` 保存当前阅读器实例的 `load / lessonId / view / ask / aiOpen / splitRatio` 等状态。
- 课程和会话不进入同一个 store：课程快照由插件自己 fetch；学习助教的 chat / input 来自独立的 `learning-tutor` 会话 snapshot，store 只记录发问结果与当前引用。
- 浏览器到 Host 的地址由 `src/client/lib/lessons.ts` 的 `routeUrl()` 统一生成：普通 `http(s)` 页面用同源 URL，Desktop 的 `dsh-app://` 页面也用同源 URL（走 DSH 的协议桥），不能直接访问另一个 origin。
- 学习库根目录默认 `$DSH_HOME/data/learning-tutor/<profileName>/`（可用 `DSH_LEARNING_TUTOR_LIBRARY_DIR` 覆盖）；旧版课程只在用户触发导入预览时读取，导入成功后写入 `courses/<courseId>/`。

## 5. 构建产物是什么

```text
package.json
  exports["."]     → dist/host/index.js       ← Host 半边（ESM）
  exports["./client"] → dist/client.js        ← Client 半边（DSH 懒加载工厂）
  dsh.bundle.patch → cordis.patch.yml         ← 启用 Host 插件行
  dsh.client.platform = "web"
  dsh.client.inject = [locale, conversation, sidebar-right]  ← client 侧依赖包
  dsh.client.immediately = true
  engines.dsh = "^0.3.0-rc.3"
```

`dist/client.js` 的外层不是普通 ES module，而是 DSH 要求的模块注册格式：

```js
window.__ModuleLoader__.load({
  id: 'dsh-learning-tutor',
  factory(require) {
    // Vite 打好的 CJS 模块体
    // require("react") / "react-dom" / "react/jsx-runtime" 来自 DSH 共享基线
    return module.exports // { apply, inject, name }
  },
});
```

当前 [`vite.config.ts`](../vite.config.ts) 在 Vite 6 的 `cjs` 输出外加上这一层 banner/footer，并：

- 把 React、ReactDOM 和 JSX runtime 作为 external；
- 其余依赖全部打进单文件；
- CSS 通过 `?inline` 在 `apply` 时注入 `<style>`；
- KaTeX 的 woff2 字体和 Material Symbols 的 SVG 在构建时内联；
- 产出 `dist/client.js.map`，并让 `check:package` 校验「只能出现四个基线 require」与「必须包含 DSH 模块 id」。

## 6. 接入的必要条件

下面按「从零把一个功能接成 DSH 插件」列。带「本插件」的条目是本仓库的选择，不一定是所有插件的唯一做法。

### 6.1 DSH 与包的基础条件

| 条件 | 本插件的落点 |
| --- | --- |
| DSH 版本满足 `engines.dsh` | `package.json`: `^0.3.0-rc.3`；实际本次验证版本 0.3.0-rc.3 |
| 包是 ESM，且有可被 Loader 解析的 Host 入口 | `type: "module"`，`exports["."] → dist/host/index.js` |
| bundle patch 被声明 | `dsh.bundle.patch → ./cordis.patch.yml` |
| patch 插入一条以包名命名的 Host 行 | id `dsh-learning-tutor:lesson-reader`，name `dsh-learning-tutor` |
| 发布文件包含运行产物、locale、icon | `files` 包含 `dist`、`cordis.patch.yml`、`locale/*.json`、`icon.svg` |

### 6.2 Host 半边

1. 导出 `apply(ctx)`，按需导出 `inject`。
2. 本插件声明 `inject = ['webServer']`，只有在 `webServer` 可用时才启动。
3. 用 `ctx.effect(() => ctx.webServer.register({...}))` 注册资源，并返回清理函数。
4. 路由使用 `kind: 'exact'`、`auth: 'required'`；这是浏览器拿课程快照的唯一数据入口。
5. 只读访问允许的课程目录；错误映射为 JSON 404 / 500，并带 `cache-control: no-store`、`x-content-type-options: nosniff`。
6. 不把凭据、个人课程或任意文件路径暴露给浏览器。

### 6.3 Client 半边

1. `package.json` 声明 `dsh.client.platform: 'web'`，并把 `exports["./client"]` 指向构建好的 bundle。
2. bundle 必须用 `window.__ModuleLoader__.load({ id: 包名, factory })` 注册，factory 最终返回 `apply`（以及 `inject` / `name`）。
3. 在当前版本中，客户端 `apply` 通过 `ctx.effect` 注册 locale 字典、样式和所有 Slot；反复启用 / 停用必须不遗留监听器、样式或 tab。
4. 通过 `ctx.inject([...])` 等待 Client service 就绪再注册：本插件在主入口等 `slots / sessions / uiSession`，在右侧栏等 `sidebarRightTabs / sidebarRight`。
5. `dsh.client.inject` 声明需要先加载的 Client 包：`dsh-client-locale`、`dsh-client-ui-conversation`、`dsh-client-ui-sidebar-right`。
6. 注册前先核对当前 DSH 的 slot 名称、注册字段、key 约束和 owner props；Slot 的契约是版本相关的，不能只凭旧源码猜。

### 6.4 会话能力（本插件的特殊必要条件）

- `sidebar.panellist` 的 `id` 与 `main` 的 `key` 对应，才能从左导航开到主面板。
- 学习助教使用独立 `learning-tutor` preset 与每课程独立普通会话；`main` 是 root-scoped，不继承主会话。两条入口（全宽与右栏）共用 `useTutorSession` / `TutorWorkspace`：本地映射 key 为 `profileKey::courseId`，首次真正发送才创建，打开课程/抽屉只恢复已有会话，不产生空聊天记录。
- 绑定真实会话必须走：`sessions.retain(id, { source: 'lessonTutor', facets: { conversation: true } })` → 等待 `reference.ready` → `uiSession.bindingSource(reference)` → snapshot 的 `hooks.chat` / `hooks.input` / `props.inputActions`，并等待输入 `phase === 'plain'` 再提交。不要把 `retain` 会改变的 session 列表放进 attach/restore 依赖，也不能每次渲染重新创建订阅闭包，否则会触发真实 Renderer 卡死。
- 发问前由 `buildTutorPrompt` 只构造局部预算上下文（问题、主动划选、当前章节/函数及定义、邻段/附近代码、课程/课标题与目标）；明确超限时保留输入并提示，不静默截断。用户问题进入独立 tutor 会话，不调用课程作者或主会话，不另调第二个模型。
- 提交锁、创建中切换课程保护、失败保留输入、失效映射重建、并发生成去重均在 Client 侧；取消 API 只在插件独占且 durable event 证明当前 turn 归属本插件请求时调用，否则仅安全暂停。

### 6.5 Locale、图标和安装

- `locale/zh.json`、`locale/en.json` 提供插件管理页的 `meta.title` / `meta.description`；`locale/*.json` 和 `./icon` 都要在 `exports` 与 `files` 中。
- Client 的界面文案通过 `ctx.locale.register(NS, { zh, en })` 与 `ctx.locale.bind(NS)` 获取，不能只写死中文。
- 图标使用包内资源（本插件用 Material Symbols Outlined SVG），安装时不需要网络请求。
- 本地开发安装前构建；发布包 / git 安装由 `prepare`（`pnpm build`）生成 `dist/`。

### 6.6 构建与调试

- Host：`tsc -p tsconfig.host.build.json`。
- Client：Vite 6 → `dist/client.js`；生产构建必须验证模块包装和外部依赖白名单。
- 改完 `package.json` 的 exports 或 bundle 路径后，**DSH 不会只凭页面刷新就重新读取 manifest**：停用再启用插件行，或重启 DSH。然后刷新页面验证。
- 调试时可用 `cordis_inspect` 的 Client `Slots.listSubTree` 查看 slot 的 owner props / registration 字段；在 DSH 打开 DevTools 查看 Console。
- 仓库自检：`npm run check`（typecheck、lint、18 文件/106 测试、build、产物检查）；改代码后需重新构建并重新启用插件行加载新 bundle。M1.3 真实验收见 [m1.3-final-acceptance/REPORT.md](../m1.3-final-acceptance/REPORT.md)。

## 7. 最小接入骨架

```text
my-plugin/
├─ package.json             # exports、dsh.bundle、dsh.client、files
├─ cordis.patch.yml         # - insert: 一条 Host 行
├─ index.js                 # Host: export apply(ctx) {}（可空）
├─ client.js                # Client: __ModuleLoader__.load + apply(ctx)
├─ locale/{zh,en}.json
├─ icon.svg
└─ docs/DETAIL.md           # 可选；不写则详情页回退到 README
```

最小 `package.json` 需要同时有：

```json
{
  "type": "module",
  "exports": {
    ".": "./dist/host/index.js",
    "./client": "./dist/client.js",
    "./locale/*.json": "./locale/*.json",
    "./icon": "./icon.svg"
  },
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": {
      "platform": "web",
      "immediately": true,
      "inject": ["@deepseek-ai/dsh-client-locale"]
    }
  }
}
```

最关键的三个自问：

1. **Host 行能被启用吗？** `cordis.patch.yml` 的 id、name 和包的 exports 对得上吗？
2. **Client 模块能被 DSH 的 browser loader 加载吗？** 注册 id 等于包名，factory 返回 `apply`，非基线依赖都打包了吗？
3. **注册的 Slot / Service 与当前 DSH 契约一致吗？** 字段、key、会话注入、销毁清理都验证了吗？

---

具体代码入口：

- Host：[`src/host/index.ts`](../src/host/index.ts)、[`src/host/lessons.ts`](../src/host/lessons.ts)
- Client 注册：[`src/client/apply.tsx`](../src/client/apply.tsx)
- 会话桥：[`src/client/components/LessonReader.tsx`](../src/client/components/LessonReader.tsx)
- 状态：[`src/client/store/workspace.ts`](../src/client/store/workspace.ts)
- 构建包装：[`vite.config.ts`](../vite.config.ts)、[`scripts/check-package.mjs`](../scripts/check-package.mjs)
- 清单：[`package.json`](../package.json)、[`cordis.patch.yml`](../cordis.patch.yml)