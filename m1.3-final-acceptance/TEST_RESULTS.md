# M1.3 Final 自动化测试结果

最终代码提交 `b59eae1`；真实验收构建 `4f46874-dirty-ce37cb6d`（同代码，构建发生在提交前）。`npm run check` **exit 0**：

- TypeScript typecheck（client/host/node）通过。
- ESLint 通过。
- Vitest：**18 个测试文件、106 个测试全部通过**（M1.2 的 93 个旧测试保留）。
- Host tsc + Vite build 通过；package/patch/locales/icon/client artifact check 通过。
- 真实 Desktop「构建诊断」显示 Host Build ID 与 Client Build ID 同为 `4f46874-dirty-ce37cb6d`，Protocol `m1.3-final-1` 一致（截图 01）。

## 重点覆盖

- `tests/client/tutor-session.test.tsx`（7 项）：延迟创建（浏览/开课/空抽屉不创建）；首次发送才创建并命名；连续追问复用；全宽/右栏共用映射；不同课程隔离与返回恢复；创建/发送失败保留重试；并发创建去重与失效映射重建；创建中切换课程不误绑定；**retain 更新 session 列表快照（retainedBy）不触发重订阅/重复 retain**（此项在旧 `4f46874` 上失败，证明能捕获真实卡死根因；修复后通过）。
- `tests/client/tutor-context.test.ts`（6 项）：Markdown 段落/标题/邻段；代码文件/语言/行号/函数签名与变量定义；无函数回退；普通问题当前章节或代码有限节选；预算只裁剪辅助上下文；问题/选区超限显式报错不静默截断。
- `tests/host/full-course.test.ts` 安全取消：共享/外部会话不 cancel；仅插件独占 claimed 且 durable events 最新 rpcId 匹配本插件才 cancel；用户其他 task 占用同一会话时 no-cancel；cancel 异常/不支持回退 paused 并如实记录。
- `tests/host/apply.test.ts`：认证 diagnostics 路由；其余原有 M1.2 回归全部通过。

## 真实实测（与自动化分开）

- 五轮真实 deepseek-flash 对话完成，首次输入 11,152 tokens，相对 131,469 基线下降 91.52%，同会话连续上下文与代码上下文回答正确（详见 metrics-before-after.json / REPORT.md / CONTEXT_EXAMPLES.md）。
- 打开课程、打开 AI 助教抽屉真实 CPU/内存稳定，未再卡死（INCIDENT_FREEZE.md）。
- 未做真实跨课程、取消、删除恢复、主题完整截图；这些明确列为未验证/发布前补测，不用自动化替代宣称。
