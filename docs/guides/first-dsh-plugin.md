# 第一次写 DSH 插件：必须懂什么、必须有哪几样东西

> 这是从之前对话整理出的入门清单，可以单独保存。
> 术语与接口名按 2026-12-17 的 DSH 0.3.0-rc.3 整理；DSH 升级后以当时的插件文档为准。
> **一句话先记住：第一次写 DSH 插件，只记四道门——装得上、启得动、加载得到、看得见。其余能力都是过了这四关之后再追加的。**

## 1. 先把 DSH 想成「界面 + 本地 Node 服务」

```text
DSH 的页面（React）       ← 用户看到的界面
DSH 的本地进程（Node）    ← 能读文件、访问数据库、开接口
```

插件可以往这两半里加代码：

- 加在页面里：**Client 半边**
- 加在 Node 进程里：**Host 半边**

只写界面时，Host 半边可以只是空的；要读本地文件、数据库或开接口，才需要写 Host 逻辑。

## 2. 你会遇到的几个核心词

| 名词 | 大白话 |
| --- | --- |
| **Bundle** | 你交给 DSH 的可安装 npm 包。一个插件就是一个包。 |
| **Host 半边** | 运行在 DSH 的 Node 进程里，负责数据和权限。入口是 `index.js`，用户看不见。 |
| **Client 半边** | 运行在 DSH 页面里的 React 代码，负责界面。入口是 `client.js`。 |
| **Cordis** | DSH 自带的插件加载与生命周期系统。第一次写只要记住：导出 `apply(ctx)`，需要的能力写进 `inject`；需要自己收尾的注册动作，用 `ctx.effect` 返回清理函数。 |
| **Slot** | DSH 页面预留的「插槽」。例如 `conversation.composer.dock` 是聊天输入框底部的位置。你把自己的 React 组件注册进这个位置，DSH 就会把它显示出来。**不能自己往 `document.body` 里挂整个页面。** |
| **Service** | DSH 通过 `ctx` 递给插件的工具。例如 `ctx.slots` 用来注册界面，`ctx.webServer` 用来在 Host 开接口，`ctx.sessions` 用来访问会话。 |
| **Session** | 一次聊天对话。只有「让 AI 回答」相关功能才需要碰它。 |
| **Manifest** | `package.json` 里的 `exports` 和 `dsh` 字段。它告诉 DSH：Host 入口、Client 入口、用哪个 patch。 |
| **Patch** | `cordis.patch.yml`。它告诉 DSH：启用这个包，并插入一条 Host 插件行。 |

## 3. 最小插件必须过四道门

```text
① 装得上 → ② 启得动 → ③ 加载得到 → ④ 看得见
```

### ① 装得上：`package.json` 写对

必须有这些信息：

- `exports["."]`：Host 入口，例如 `./index.js`
- `exports["./client"]`：Client 入口，例如 `./client.js`
- `dsh.bundle.patch`：指向 `./cordis.patch.yml`
- `dsh.client.platform`: `"web"`
- `dsh.client.inject`：使用官方 Slot 时，列出提供该 Slot 的客户端包

没有它：DSH 插件页不认这个包。

一份最小字段示意（不是完整 package.json）：

```json
{
  "name": "my-first-plugin",
  "type": "module",
  "exports": {
    ".": "./index.js",
    "./client": "./client.js"
  },
  "dsh": {
    "bundle": {
      "patch": "./cordis.patch.yml"
    },
    "client": {
      "platform": "web",
      "inject": ["@deepseek-ai/dsh-client-ui-conversation"]
    }
  }
}
```

**包名要在三处对得上**：`package.json` 的 `name`、Client 模块的 `id`、`cordis.patch.yml` 中 Host 行的 `name`。

### ② 启得动：Host 行能被启用

`cordis.patch.yml` 里插入一条 Host 插件行：

```yaml
- insert:
    - id: my-first-plugin:hello
      name: my-first-plugin
```

Host 的 `index.js` 至少要有：

```js
export function apply(ctx) {}
```

没有它：包虽然装了，但插件不会进入启用状态，Client 也不会被加载。

如果 Host 要用 DSH 的能力，要写出来，例如：

```js
export const inject = ['webServer']
```

### ③ 加载得到：Client bundle 要符合 DSH 的加载格式

DSH 的浏览器端**不是直接 `import client.js`**，而是要求你注册一个模块：

```js
window.__ModuleLoader__.load({
  id: 'my-first-plugin',          // 必须等于 package.json 的 name
  factory(require) {
    // 这里写 React 组件

    return {
      inject: ['slots'],
      apply(ctx) {
        // 往 Slot 里注册组件
      },
    }
  },
})
```

没有它：页面控制台会报模块加载错误，界面不出现。

用了 Vite 6 之后，**Vite 构建出来的 JS 还要再包上这一层**，然后放到 `dist/client.js`。第一次试验也可以先手写一个根目录 `client.js`，先确认加载契约，再换成 TS + React + Vite。

### ④ 看得见：选对一个 Slot，把组件注册进去

这是 DSH 插件 UI 的核心。

比如想在聊天输入框下面加一个 Hello 组件，可以选 `conversation.composer.dock` 这个 Slot：

```js
window.__ModuleLoader__.load({
  id: 'my-first-plugin',
  factory(require) {
    const React = require('react')

    function Hello() {
      return React.createElement('div', null, 'Hello DSH')
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            { name: 'conversation.composer.dock', id: 'hello' },
            Hello,
          ),
        )
      },
    }
  },
})
```

没有它：`apply` 执行了，但页面什么都不显示。

## 4. 三个 `inject` 不是同一个东西

新手很容易看晕：

| 写在哪里 | 例子 | 含义 |
| --- | --- | --- |
| Client 模块导出的 `inject` | `inject: ['slots']` | 我这个 Client 插件需要 DSH 的 `slots` 服务，服务就绪后再执行 `apply` |
| `package.json` 的 `dsh.client.inject` | `["@deepseek-ai/dsh-client-ui-conversation"]` | 我用的 Slot 来自这个官方 Client 包，请让它先加载 |
| Host 模块导出的 `inject` | `export const inject = ['webServer']` | 我的 Host 插件需要 DSH 的本地 Web 服务，就绪后再执行 `apply` |

## 5. 其余功能：不是起步必需，用到再加

| 你想做什么 | 额外需要什么 |
| --- | --- |
| 显示一个小卡片 / 按钮 | 一个 Slot + Client 注册 |
| 读本地文件 / 数据库 | Host：`inject: ['webServer']`，注册一个接口；Client 用 `fetch` 请求它 |
| 左侧出现一个全宽页面 | 同时注册 `sidebar.panellist` 和 `main`，两边 id 要相同 |
| 右侧栏 tab | `sidebarRightTabs` 加两个右侧栏 slot，三处 kind 要相同 |
| 让当前 AI 会话回答问题 | 拿到 session 和 `inputActions`，调用 `insertQuote()` / `submit()`；右侧栏会自动拿到，`main` 全宽页要自己绑定 |
| 插件管理页有名字、说明、图标 | `locale/*.json` + `icon.svg` |

## 6. 第一次写，建议只做这个最小闭环

```text
my-first-plugin/
├─ package.json       # exports + dsh 字段
├─ cordis.patch.yml   # 插入一条 Host 行
├─ index.js           # export function apply() {}
├─ client.js          # __ModuleLoader__.load + 注册一个 Slot
├─ locale/zh.json
├─ locale/en.json
└─ icon.svg
```

先做：

1. Host `apply()` 留空；
2. Client 只往 `conversation.composer.dock` 注册一个静态组件；
3. 不碰 Session，不碰全宽页面，不碰右侧栏 tab；
4. 在 DSH 里看到组件后，再逐步加数据接口和 AI 问答。

## 7. 症状对照表

| 看到的现象 | 先检查哪里 |
| --- | --- |
| 插件页添加失败 / 找不到入口 | ① `package.json` 的 `exports`、`dsh.bundle.patch`、包名 |
| 包在，但启用不了 | ② `cordis.patch.yml` 的 Host 行与 `index.js` 的 `apply` |
| 页面控制台报模块加载错误 | ③ Client 是不是 `window.__ModuleLoader__.load(...)` 格式 |
| `apply` 跑了，页面空白 | ④ Slot 名、`ctx.slots.register` 的 `name`/`id`、`dsh.client.inject` 是否选对 |
| 看不清 `inject` | 回看第 4 节：Client 模块、`dsh.client.inject`、Host 模块是三回事 |

---

**最后再记一次：能装、能启、能加载、能看见。**
