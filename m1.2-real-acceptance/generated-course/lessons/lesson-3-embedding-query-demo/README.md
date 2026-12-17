# 第 3 课：把积木拼起来——Embedding 查表与 Top-K 相似度查询

前两课已经有了 `lookup_vector` 和 `cosine_similarity`。这一课把它们接成一条真正的检索流水线，交付可单独运行的 `embedding_demo.py`：输入一个查询词和 `k`，返回最相似的前 `k` 个**其他词**及分数。

仍然使用同一张 12 词 × 4 维主表，不修改它的行序和数值。**它是人为构造的课堂数据，不是训练出来的真实 Embedding。** 最终的查询器能执行“给定向量的余弦 Top-K”，但不证明它理解现实语义；表中每个词也只有一个固定向量，不处理上下文或多义词。

> 本课代码是静态示例，尚未在课程创作环境中实际执行；预期输出供运行后对照。

## 学习目标

- 实现 `search_similar(query, k, words, word_to_id, matrix)`，返回 `list[tuple[str, float]]`，其中不含查询词自身，项数不超过 `k`。
- 理解并实现完整流程：校验输入 → 查查询向量 → 遍历候选并排除自身 → 余弦算分 → 按全精度排序 → 截取前 k 个。
- 分数降序排列；同分时按词表 ID 升序排列，结果可重复。
- 对不是正整数的 `k`、未知查询词、零查询向量和结构不一致的表明确报错，而不是返回空列表或错误结果。

## 从两个函数到一条检索流水线

把输入输出想成一个带类型的函数。JavaScript/TypeScript 里可以写成这样，Python 的返回结构与之对应：

```ts
type SearchResult = [word: string, score: number];

function searchSimilar(
  query: string,
  k: number,
  words: string[],
  wordToId: Record<string, number>,
  matrix: number[][],
): SearchResult[] { /* ... */ }
```

```text
输入 query="猫", k=3
  │
  ├─ 1. 检查 k、words、word_to_id、matrix 的结构是否自洽
  ├─ 2. 用 lookup_vector 取查询向量；查不到就报错
  ├─ 3. 遍历每一个候选词
  │      ├─ 候选 ID == 查询 ID？跳过（这就是排除自身）
  │      ├─ 取出候选向量
  │      └─ cosine_similarity(query_vector, candidate_vector) → 全精度分数
  ├─ 4. 按 (-score, candidate_id) 排序
  └─ 5. 取前 k 项，去掉内部 ID → [("老虎", …), ("狗", …), …]
```

**Top-K** 的意思是“分数最高的 k 项”。本课的候选集是表中除查询词外的所有词；`k` 只控制最后保留几项，不影响算分。按**相似度**排序时高分在前；不要把它和第二课的**余弦距离**混为一谈——若存的是距离，就应小分在前。

排序键可以直接对照 JavaScript 的比较器：

```ts
// JS 思路：先按分数从高到低；分数相同再按 ID 从小到大。
items.sort((x, y) => (y.score - x.score) || (x.id - y.id));
```

Python 的 `sort(key=...)` 只需要为每项生成一个“排序键”。本课用 `(-score, candidate_id)`：Python 默认升序，分数取负后，大分数会排在前面；第一项相等时比较第二项，小 ID 在前。它和上面的 TS 比较器表达同一条规则。

## 两条容易忽略的排序规则

### 同分时按 ID，而不是交给巧合

浮点分数恰好相等时，不能依赖“候选恰好按什么顺序被遍历”。本课明确约定**同分按词表 ID 升序**；因此排序键始终包含 `candidate_id`。这样即使两个候选向量完全一样，输出也固定可复现。后面的可选挑战会用同分测试表验证。

### 先按完整精度排序，再决定怎么显示

返回的分数保持完整浮点精度，只在 `print` 时才用 `:.6f`。若先 `round(score, 2)` 再排序，两个实际上有差别的分数可能都变成 `1.00`，名字顺序就只能靠 ID 碰运气。例如查询 `[1, 0]`：

```text
候选 p = [100, 1]：cos ≈ 0.999950
候选 r = [100, 2]：cos ≈ 0.999800
```

保留两位小数时两者都会变成 `1.00`，但全精度下 p 更接近。假如 r 的 ID 更小，先舍入再按 ID 排就会把较差的 r 排前。**排序用原值，显示才舍入。**

## 先校验，再检索

最终函数比前两课多检查两类事情：

1. **`k` 必须是正整数。** `k=0`、负数、小数都报错。Python 里布尔值 `True`/`False` 是 `int` 的子类（`isinstance(True, int)` 为真），所以要单独排除 `bool`，相当于 JS 的 `Number.isInteger(k)` 还要排除非正数。
2. **表必须自洽。** `matrix` 必须是二维的；`words` 的项数、`word_to_id` 的条目数、矩阵行数都必须等于 `V`；而且对每个位置 `i`，`word_to_id[words[i]]` 必须正好等于 `i`。仅仅“数量相同”不够：如果只交换映射里的两个 ID，行数没变，但会取错词。

约定以下非法输入都抛出带原因的 `ValueError`（`lookup_vector` 的返回约定不变：未知词仍返回 `None`，由 `search_similar` 改成明确的错误）：

| 情况 | 例子 | `search_similar` 的行为 |
|---|---|---|
| 非法 `k` | `k=0`、`k=-1`、`k=1.5`、`k=True` | 抛出 `ValueError` |
| 未知查询词 | `"鲸鱼"` 不在词表 | 抛出 `ValueError`，不返回空列表 |
| 零查询向量 | 把查询词那一行改成全 0 | 抛出 `ValueError`；即使表里只有这一个词也不能漏掉 |
| 表结构不一致 | 矩阵少一行；词表与 `words` 行号不对齐；表不是二维 | 抛出 `ValueError` |

为什么不做“容错返回空列表”？拼错的词、坏掉的表和合法但没邻居是不同问题。静默返回 `[]` 会把调用方的 bug 伪装成“没有相似项”。若产品想对用户隐藏错误，应在**调用层**捕获异常后决定怎样展示，而不是在核心函数里吞掉。

`k` 大于候选数不算错误：表有 12 个词时查询一个词只剩 11 个候选，`k=12` 就返回这 11 项。只有 `k < 1` 或类型不对才拒绝。

## 实现 search_similar

完整文件见 `examples/embedding_demo.py`，其中 `WORDS`、`WORD_TO_ID`、`EMBEDDINGS`、`lookup_vector` 和 `cosine_similarity` 都原样来自前两课。下面先看新增的检索函数；注释说明了每个分支为何存在。

```python
def search_similar(
    query: str,
    k: int,
    words: list[str],
    word_to_id: dict[str, int],
    matrix: np.ndarray,
) -> list[tuple[str, float]]:
    """返回除 query 自身外、余弦相似度最高的至多 k 个 (词, 全精度分数)。"""
    # ── 1. 先验证 k。Python 的 bool 是 int 子类，必须单独排除 True/False。
    if isinstance(k, bool) or not isinstance(k, int) or k < 1:
        raise ValueError(f"k 必须是正整数，实际得到：{k!r}")

    # ── 2. 验证整张表。这里比 lookup_vector 的检查更严格，因为检索会信任整张表。
    if matrix.ndim != 2:
        raise ValueError(f"matrix 必须是二维的，实际 shape 为 {matrix.shape}")

    token_count, _dimension = matrix.shape
    if len(words) != token_count or len(word_to_id) != token_count:
        raise ValueError(
            "表不一致：words 有 "
            f"{len(words)} 个词，词表有 {len(word_to_id)} 个 ID，矩阵有 {token_count} 行"
        )

    # 不只比较数量：words[i] 必须真的指向第 i 行。
    # 这样重复词、缺失 ID、行号错位或 ID 置换都会在入口被拒绝。
    for expected_id, word in enumerate(words):
        if word_to_id.get(word) != expected_id:
            raise ValueError(
                f"词表映射与 words 的行号不一致：位置 {expected_id} 应为 {word!r}"
            )

    # ── 3. 查查询向量。lookup_vector 对未知词返回 None，这里升级为明确错误。
    query_vector = lookup_vector(query, word_to_id, matrix)
    if query_vector is None:
        raise ValueError(f"查询词 {query!r} 不在词表中")

    # 在进入候选循环前检查零查询向量：否则只有一个词的退化表根本不会调用 cosine，
    # 就会静默返回 []，满足不了“零查询向量必须报错”的约定。
    if float(np.linalg.norm(query_vector)) == 0.0:
        raise ValueError(f"查询词 {query!r} 的向量是零向量，不能计算余弦相似度")

    query_id = word_to_id[query]

    # ── 4. 给每个其他候选算分。不要原地算完一项就 round，保留原值。
    scored: list[tuple[int, str, float]] = []
    for candidate_id, candidate_word in enumerate(words):
        if candidate_id == query_id:
            continue  # 按 ID 排除自身；别把“最像自己”的自己放进结果

        candidate_vector = lookup_vector(candidate_word, word_to_id, matrix)
        if candidate_vector is None:
            # 前面的完整校验已保证不会到这里；保留分支以防后续改动绕过校验。
            raise ValueError(f"表不一致：候选词 {candidate_word!r} 没有向量")

        score = cosine_similarity(query_vector, candidate_vector)
        scored.append((candidate_id, candidate_word, score))

    # ── 5. 排序键是 (-score, candidate_id)：
    # Python 升序排列；分数取负 → 大分数在前；同分时小 ID 在前。
    # 这相当于 JS 比较器先比较 y.score - x.score，再比较 x.id - y.id。
    scored.sort(key=lambda item: (-item[2], item[0]))

    # ── 6. 取前 k 项并去掉内部 ID，只把词和全精度分数交给调用方。
    # 若 k 大于候选数，切片自然返回全部候选；无需特判，也绝不能把查询词补回来。
    return [(word, score) for _candidate_id, word, score in scored[:k]]
```

运行入口仍然只有简单三类查询，先观察结果，再进入练习做修改和破坏性测试：

```python
if __name__ == "__main__":
    for query in ["猫", "Python", "面包"]:
        results = search_similar(query, 3, WORDS, WORD_TO_ID, EMBEDDINGS)
        print(f"\n查询：{query}（排除自身，Top-3）")
        for rank, (word, score) in enumerate(results, start=1):
            # 只在显示时保留 6 位小数；results 中的 score 仍是原始 float。
            print(f"{rank}. {word}  {score:.6f}")
```

预期输出：

```text
查询：猫（排除自身，Top-3）
1. 老虎  0.999905
2. 狗  0.999209
3. 自行车  0.089030

查询：Python（排除自身，Top-3）
1. 算法  0.999846
2. 数据库  0.999771
3. 火车  0.062141

查询：面包（排除自身，Top-3）
1. 香蕉  0.999828
2. 苹果  0.999639
3. 自行车  0.083591
```

先看输出是否合理：每个查询都不含自己，各有 3 项，分数从高到低。“猫”的结果里，同组“老虎”“狗”在人为设置的主题方向上很接近，第三名才是跨组的“自行车”。这不是模型发现的知识，而是我们构造的行向量及其归一化方向带来的算术结果。换上真实训练得到的、维度相同的 Embedding 表，代码可以对其做同样的余弦检索；那时结果是否有用，还需要数据和评估来证明。

## 常见错误及原因

| 错误 | 后果 | 怎样检查和修正 |
|---|---|---|
| 忘记排除查询词自身 | 与自身余弦恒为 1，“猫”永远排第一 | 用 `candidate_id == query_id` 跳过；检查结果中不含 `query` |
| 只用 `enumerate` 的遍历顺序当同分规则 | 当前数据下可能看似正常，调整插入顺序或实现细节后就变 | 排序键写全 `(-score, candidate_id)`，用同分测试验证 |
| 先把分数 `round` 到两位，再排序 | 真实差异被抹平，ID 或输入顺序可能把较差项排前 | 原值排序，`print(f"{score:.6f}")` 阶段才格式化 |
| 写 `if not isinstance(k, int) or k < 1` 却忘了 `bool` | `True` 被当成 `1` 通过校验 | 测试 `k=True`、`k=False`、`k=0` 都应抛出 `ValueError` |
| 只检查 `len(words) == len(matrix)`，不检查对应关系 | 交换映射 ID 或行后仍能运行，但静默返回错词 | 对每个 `i` 检查 `word_to_id.get(words[i]) == i`，故意交换“猫”“狗”的 ID 应报错 |
| 查不到词就返回 `[]` | 拼写错误被伪装为“没有相似项” | 查询“鲸鱼”应得到带 `鲸鱼` 字样的 `ValueError` |
| 从 `lookup_vector` 直接拿未知查询向量后继续算 | `None` 传进余弦函数，出现类型不清的报错 | `search_similar` 在入口把 `None` 转成明确的未知词错误 |

## 练习：从运行到破坏性测试

### 练习 1（基础）：核对三条 Top-3

运行完整示例，回答：

1. “猫”“Python”“面包”各返回哪三项？哪一项是各自的第一名？
2. 三项中是否出现查询词自身？每组是否正好 3 项？分数是否不增？
3. 手算核对“猫”与“狗”的余弦，或用你上一课的代码重算，确认为什么输出中是 `0.999209`。

自查：把预期输出遮住先自己运行。若第一名是查询词自己，先检查 `candidate_id == query_id` 的跳过逻辑。

<details>
<summary>查看练习 1 的答案</summary>

预期是上面的完整输出：“猫”依次为老虎、狗、自行车；“Python”依次为算法、数据库、火车；“面包”依次为香蕉、苹果、自行车。它们都不包含查询词自己，每组 3 项，分数降序；“自行车”虽然第三，却不是同组词，这完全是人工表的方向安排。

“猫” `[0.95, 0.05, 0.02, 0.01]` 与“狗” `[0.90, 0.08, 0.03, 0.02]` 的点积是 `0.8598`，两个 L2 长度之积约为 `0.860480883`，所以余弦约为 `0.9992087`，显示为 `0.999209`。排序和比较使用这个原始分数，而不是显示用的字符串。

</details>

### 练习 2（变化）：改 k、改一行、改坏输入

1. 把“猫”的 `k` 改成 `12`。返回几项？是否包含全部其他 11 个词且仍不含“猫”？`k=0` 呢？
2. 复制矩阵并只把“自行车”那一行（ID 4）改成 `[0.95, 0.05, 0.02, 0.01]`，保持其他行、词表和查询不变。重新查询“猫”的 Top-3，名次如何变化？这说明分数由什么决定？
3. 分别测试未知词“鲸鱼”、`k=0`、全零的“猫”查询向量，以及删掉最后一行的矩阵。记录每条错误信息并判断它对应哪条校验。

自查：第 1 问，`k=12` 返回 11 项，`k=0` 抛出错误；第 2 问“自行车”成为第一；第 3 问应是四个明确的 `ValueError`，不能出现 `[]`、`None` 或 `nan`。

<details>
<summary>查看练习 2 的预期结果与答案</summary>

第 1 问：

```python
all_others = search_similar("猫", 12, WORDS, WORD_TO_ID, EMBEDDINGS)
print(len(all_others))                          # 11，被 min(k, 候选数) 限制
print([word for word, _score in all_others])   # 全部其他词，不含“猫”
print(len(search_similar("猫", 3, WORDS, WORD_TO_ID, EMBEDDINGS)))  # 3
```

候选只有 11 个，切片 `scored[:12]` 最多取到 11 项，因此 `k=12` 不是错误。`k=0` 在执行前就被正整数检查拒绝：`k 必须是正整数，实际得到：0`。

第 2 问：

```python
changed = EMBEDDINGS.copy()
changed[4] = [0.95, 0.05, 0.02, 0.01]   # 自行车现在与“猫”的向量完全相同

for word, score in search_similar("猫", 3, WORDS, WORD_TO_ID, changed):
    print(f"{word}  {score:.6f}")

# 自行车  1.000000
# 老虎  0.999905
# 狗  0.999209
```

“自行车”原来排第三，现在与“猫”同方向且同长度，余弦为 1，跃居第一；“老虎”“狗”的分数保持不变。向量是“自行车”原来的 **动物主题分量**被人为改大，分数就变了；这是输入数据的作用，不是程序学到了新知识。用 `.copy()` 是为了不破坏后面还要用的原表。

第 3 问：

```python
zero_query_table = EMBEDDINGS.copy()
zero_query_table[0] = 0.0  # 只把“猫”的向量改为全零

tests = [
    ("未知词", lambda: search_similar("鲸鱼", 3, WORDS, WORD_TO_ID, EMBEDDINGS)),
    ("非法 k", lambda: search_similar("猫", 0, WORDS, WORD_TO_ID, EMBEDDINGS)),
    ("零查询向量", lambda: search_similar("猫", 3, WORDS, WORD_TO_ID, zero_query_table)),
    ("矩阵少一行", lambda: search_similar("猫", 3, WORDS, WORD_TO_ID, EMBEDDINGS[:-1])),
]

for label, action in tests:
    try:
        action()
    except ValueError as error:
        print(f"{label}: {error}")
```

预期四条错误：

```text
未知词: 查询词 '鲸鱼' 不在词表中
非法 k: k 必须是正整数，实际得到：0
零查询向量: 查询词 '猫' 的向量是零向量，不能计算余弦相似度
矩阵少一行: 表不一致：words 有 12 个词，词表有 12 个 ID，矩阵有 11 行
```

`tests` 列表里存的是暂时不执行的函数（上例用 `lambda`）。循环时调用 `action()` 才会触发各自异常，`except` 接住后只打印标签和原因。若候选词中出现零向量而查询向量非零，`cosine_similarity` 也会抛出“零向量没有方向，不能计算余弦相似度”，整个检索不会悄悄跳过那个候选继续给结果。

</details>

### 可选挑战：人为制造同分，并验证“先排序、后显示”

1. 用一张独立的 3 维测试表，词为 `["查询", "并列甲", "并列乙", "并列丙", "垂直"]`，向量依次为 `[1,0,0]` 三次重复在三个并列词上，另有一个查询 `[1,0,0]` 和 `[0,1,0]`。查询“查询”，取 `k=3`。并列为 1.0 时，输出顺序是什么？若 `k=4` 呢？
2. 对查询 `q=[1,0]`，比较 `p=[100,1]` 和 `r=[100,2]` 的余弦。若先保留两位小数再排序会出现什么问题？说明最终实现应该在什么时候舍入。

自查：同分输出应按“并列甲、并列乙、并列丙”的 ID 顺序；`k=4` 时“垂直”以 0.0 排在最后。第 2 问中两者的余弦在全精度下可区分，但保留两位小数都会变成 1.00。

<details>
<summary>查看挑战的答案</summary>

```python
tie_words = ["查询", "并列甲", "并列乙", "并列丙", "垂直"]
tie_ids = {word: i for i, word in enumerate(tie_words)}
tie_matrix = np.array([
    [1.0, 0.0, 0.0],  # 查询，ID 0
    [1.0, 0.0, 0.0],  # 并列甲，ID 1
    [1.0, 0.0, 0.0],  # 并列乙，ID 2
    [1.0, 0.0, 0.0],  # 并列丙，ID 3
    [0.0, 1.0, 0.0],  # 垂直，ID 4
], dtype=np.float64)

print(search_similar("查询", 3, tie_words, tie_ids, tie_matrix))
# [('并列甲', 1.0), ('并列乙', 1.0), ('并列丙', 1.0)]

print(search_similar("查询", 4, tie_words, tie_ids, tie_matrix))
# [('并列甲', 1.0), ('并列乙', 1.0), ('并列丙', 1.0), ('垂直', 0.0)]
```

三个并列候选的分数相同，排序键的第二项 `candidate_id` 依次是 1、2、3，所以输出顺序固定。查询自身的 ID 是 0，在算分前已被排除。`k=4` 时“垂直”余弦为 0，接在后面。这张 3 维表仅为验证同分规则，不替换主表，也不代表真实语义。

```python
q = np.array([1.0, 0.0])
p = np.array([100.0, 1.0])
r = np.array([100.0, 2.0])

print(f"{cosine_similarity(q, p):.6f}")  # 0.999950
print(f"{cosine_similarity(q, r):.6f}")  # 0.999800
print(round(cosine_similarity(q, p), 2), round(cosine_similarity(q, r), 2))
# 1.0 1.0
```

全精度下 `p` 的余弦更高；舍入到两位后两者同为 `1.0`，若按四舍五入后的值排序，就无法知道原本谁更靠前，甚至可能因 ID 顺序反排。因此函数返回完整分数、排序使用完整分数，只有最后的显示格式才保留小数。

</details>

## 检查点与完成后的边界

确认你能做到：

- [ ] 不看流程说明，画出“校验 → 查查询向量 → 遍历 → 排除自身 → 算分 → 排序 → 截取”的顺序，并说明每一步少了会怎样。
- [ ] 独立运行脚本，复现三组 Top-3：结果中不含查询词，每组不超过 `k` 项，分数按全精度降序；同分时按 ID 升序。
- [ ] 说明 `k=12` 为什么返回 11 项，`k=True`、`k=0`、未知词、零查询向量、矩阵少一行分别在哪一层被拒绝。
- [ ] 解释为什么排序前不能先四舍五入，以及为什么“分数高”不等于真实语义相关。

你现在拥有的是一个**可运行、可说明边界的单文件查表与余弦 Top-K 示例**：给它词表、映射和向量矩阵，它能查向量、算方向相似度、排除自身并返回前 k 个邻居。它没有训练 Embedding、没有分词器、没有上下文表示，也不是向量数据库；主表的邻居关系由作者的主题设定决定，只能证明数据结构和算法按意图工作。若把同一套函数用于真实训练得到的 Embedding，代码结构仍然适用，但语义质量必须由真实模型、数据和评估来证明；继续深入时，可以再学习 Embedding 训练、真实分词、向量索引和近似最近邻检索。