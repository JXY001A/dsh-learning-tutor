# 真实运行截图（最终修复构建 `4f46874-dirty-ce37cb6d`，未合成）

- `01-build-ids-match.jpg`：真实 Desktop「构建诊断」；Plugin 0.2.0，Client=Host=`4f46874-dirty-ce37cb6d`，Protocol `m1.3-final-1` 一致。
- `02-catalog-final-build.jpg`：最终构建下的学习库 catalog。
- `03-first-real-answer.jpg`：右栏/全宽学习工作台中第一轮真实回答（Markdown 段落划选，问题“请助教讲解上面引用的这段内容”，内容解释 Embedding 查表）。
- `04-followup-real-answer.jpg`：连续追问“那这些数字是人工设置的，还是模型训练出来的？”的真实回答，展示人工占位 vs 训练参数及上下文衔接。
- `05-right-sidebar-restored-history.jpg`：右栏入口打开课程后恢复既有独立学习会话历史；后续全宽入口继续写入同一会话。
- `06-code-question-answer.jpg`：第二课参考代码划选（L100 `np.clip` 附近）真实回答；展示自动补全函数上下文并指出选区原文截断。
- `07-code-followup-answer.jpg`：代码追问“如果不除以两个向量的长度会发生什么？”真实回答，解释点积含长度与余弦归一化。

## 未取得/延后（不伪造）

原始要求中的“首次打开课程/空抽屉”最终构建独立截图未单独保留（同一路径在修复后已经真实运行并验证，02–07 为最终构建的真实截图）；切换**另一门独立课程**、深色主题、浅色主题独立截图、真实取消/停止及真实创建失败截图未取得，列入发布前补测。没有使用旧 M1.2 截图、模拟图或生成图冒充。
