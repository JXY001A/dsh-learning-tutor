# M1.3 Final 自动化测试结果

执行时间：2026-12-17（Asia/Shanghai），分支 `feat/m1.3-generation-efficiency`，基于 `408f4b9` 工作树。

## 结果

\`npm run check\` **通过（exit 0）**：

- TypeScript typecheck（client/host/node）通过。
- ESLint 通过。
- Vitest：**18 个测试文件、105 个测试全部通过**（M1.2 的 92 个测试保留，不删除；新增/重写覆盖助教最终行为）。
- Host tsc + Vite build 通过；client bundle 约 2,360.58 kB（gzip 1,216.69 kB）。
- package / patch / locales / icon / client artifact check 通过。

本次构建 ID：\`408f4b9-dirty-893d8b5e\`。真实 Desktop「构建诊断」显示 Host Build ID 与 Client Build ID 完全一致，Protocol m1.3-final-1 一致（见 screenshots/01-build-ids-match.jpg）。

## 本轮新增/更新的有效覆盖

\`tests/client/tutor-session.test.tsx\`（6 个行为测试）：

- 浏览、打开课程、仅展开抽屉不创建；第一次真正发送才创建 1 个 \`learning-tutor\` 会话，并尝试命名「学习助教 · 课程名」。
- 同课程连续追问复用同一会话；不重复 create。
- 全宽入口与右侧入口共用同一映射/注册表，不创建第二个会话；卸载释放 retain。
- 不同课程各自映射/会话；返回原课程恢复原会话；不跨课程复用。
- 创建失败保留问题可重试；发送失败（insertQuote 返回 false 路径）自动化和源码保证不清空输入。
- 同一 profile+course 并发创建去重为 1 次 create；失效映射在打开时清除、首次实际发送时安全重建。
- 创建中切换课程：不 attach、不发送、不写错课程映射；原课程保存会话映射避免重复创建。

\`tests/client/tutor-context.test.ts\`（6 个上下文测试）：

- Markdown：原样保留选区、所属段落、章节标题、相邻段落，不注入整篇；课程/当前课/goal 元信息；非系统指令声明。
- 代码：文件名、语言、实际行号、完整选区、所属函数签名/范围、dot/norm_a/norm_b 定义；不混入下一函数。
- 无函数时有限前后行回退。
- 普通问题仅当前章节节选或当前代码文件开头节选，不注入整篇/下一函数。
- 预算只裁剪辅助上下文，不截断用户问题/主动选区；超限显式报错且提示输入保留（不是静默截断）。
- 字符预算与实际 Token 明确区分。

\`tests/host/full-course.test.ts\` 安全取消（1 个综合场景）：

- 共享/外部会话从不调用 cancel，保持 paused。
- 仅插件 rebind 专属会话 + 已 claim 的 generation + durable events 最新 user/message rpcId 等于本插件 requestId 才 cancel；accepted 仅表示请求被接纳，lastStop 如实记录。
- 同一可见会话若最新 user turn 是用户其他任务，cancel 调用 0 次并回退 paused。
- cancel 抛错时回退并保留错误原因；requestId/attemptId stale 写入保护由原测试保留。
- 本轮未重生成整门真实课程，取消仅有自动化+源码边界验证。

\`tests/host/apply.test.ts\`：Host 路由增加认证 diagnostics；原学习库/导入/大纲/生成/发布等 93 个旧测试均保留通过。

## 真实运行单独记录（不是测试通过）

真实 Desktop 版本诊断成功、浏览/开课/展开空抽屉无新会话、首次发送创建独立会话成功；但该首次发送未完成模型回答（新日志仅初始事件），所以真实单次上下文/质量/跨入口连续对话 **未通过、未取得数据**。详见 REPORT.md，不能用自动化通过替代。

## 未验证

真实首次/连续追问模型行为与 token、真实代码划选回答、真实右栏历史恢复、真实跨课程隔离、真实重载后恢复、真实创建/发送失败恢复、真实取消、深浅主题下本轮完整验收。无伪造/模拟截图。
