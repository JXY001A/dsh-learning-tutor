# 第 1 课：Embedding 向量与查表——从词到矩阵的一行

这一课只解决一个问题：**给一个词，怎样从 Embedding 表里取出它对应的那一行数？**

## 学习目标

学完本课，你应该能够：

- 用自己的话说明 token、Embedding 向量、维度 `D` 和 Embedding 表形状 `(V, D)` 的关系。
- 沿着“词 → 整数 ID → 矩阵的第 ID 行”查出向量，而不是误取一列。
- 独立实现 `lookup_vector(word, word_to_id, matrix)`：已知词返回向量，未知词返回 `None`，矩阵结构不合法时抛出 `ValueError`。
- 区分“取出已有向量”和“用模型生成向量”，不把本课的人工表当作真实语义能力的证据。

本课不会计算两个词有多相似，那是第二课的任务。

> 下面的代码是供你保存并运行的静态示例，尚未在课程创作环境中实际执行；标出的输出用于运行后对照。请先看代码和预测，再在自己的 Python 环境里核对。

## 从字符串到一行数

在 JavaScript 里，处理一组用户时，你可能会写 `users[id]`：先拿到数字 ID，再从数组里取出对应对象。Embedding 查表几乎就是这个结构，只不过取出来的是一行浮点数：

```text
"面包"  ──查词表──▶  8  ──取第 8 行──▶  [0.01, 0.02, 0.84, 0.03]
```

这里有三个不同的东西：

- **token**：被表示的单位。本课把一个完整的表内词项当作一个 token，不讨论真实模型怎样分词。
- **Embedding 向量**：一串**长度固定**的浮点数，用来在数值空间里表示这个 token。向量里没有汉字，只有数。
- **Embedding 表（矩阵）**：把所有 token 的向量按行叠起来。若共有 `V` 个 token、每个向量有 `D` 个数，形状就是 `(V, D)`。

为什么要把词变成数？因为字符串不能直接拿来做乘法、求和等数值运算。在真实系统中，模型表示 token 的这组数由训练得到，让数值关系能服务于它的任务。**本课把“怎样学出这些数”留作黑盒，只研究拿到数之后怎样存和取**。这是“从零实现查表与检索”的范围，不等于“从零训练 Embedding”。

为了让后面的例子能手算，我们使用下面这张 **12 个词 × 4 维** 的表。列名是我们为教学临时设定的主题分数；它们不是概率，没有“每行加起来等于 1”的规则，也不是真实 Embedding 的通用维度标签。

| ID | 词 | 第 0 维：动物主题 | 第 1 维：交通主题 | 第 2 维：食物主题 | 第 3 维：编程主题 |
|---:|---|---:|---:|---:|---:|
| 0 | 猫 | 0.95 | 0.05 | 0.02 | 0.01 |
| 1 | 狗 | 0.90 | 0.08 | 0.03 | 0.02 |
| 2 | 老虎 | 0.80 | 0.04 | 0.01 | 0.00 |
| 3 | 汽车 | 0.02 | 0.92 | 0.04 | 0.03 |
| 4 | 自行车 | 0.03 | 0.85 | 0.05 | 0.02 |
| 5 | 火车 | 0.01 | 0.75 | 0.04 | 0.03 |
| 6 | 苹果 | 0.02 | 0.02 | 0.94 | 0.01 |
| 7 | 香蕉 | 0.01 | 0.01 | 0.90 | 0.02 |
| 8 | 面包 | 0.01 | 0.02 | 0.84 | 0.03 |
| 9 | Python | 0.01 | 0.02 | 0.02 | 0.95 |
| 10 | 算法 | 0.00 | 0.01 | 0.01 | 0.90 |
| 11 | 数据库 | 0.02 | 0.03 | 0.01 | 0.85 |

“苹果”在这里只按水果主题安排，“Python”只按编程主题安排——这是表的设定。真实的上下文 Embedding 可以随句子改变，一个 token 也可能有不同用法；本课先研究“每个 token 固定一行”的基础情况。

## 为什么查表要分两步

矩阵用整数位置索引，字符串不能直接当行号。所以需要两份互相对应的数据：

```python
# JS/TS 里的思路：
# const wordToId = { "猫": 0, "狗": 1, ... };
# const vector = matrix[wordToId["猫"]];
```

Python 的字典 `dict` 很像对象或 `Map`，NumPy 的二维数组 `ndarray` 则提供了带形状的数值矩阵：

```python
row_id = WORD_TO_ID["猫"]     # 0
vector = EMBEDDINGS[row_id]   # 第 0 行，不是第 0 列
```

也可以不存 ID，直接做 `word → 一行向量` 的映射。本课仍采用 `word → id → row`，因为后面要对整张表做相似度计算时，行号能明确指明“第几个候选”。现在先记住：**ID 是地址，向量才是内容；行号从 0 开始，ID 为 0 完全正常。**

## 写出 lookup_vector

新建一个目录，把下面代码保存为 `embedding_lookup.py`，在终端用 `python embedding_lookup.py` 运行。示例文件也随本课提供；如果手工复制，注意 `EMBEDDINGS` 每行都要有 4 个数。

```python
import numpy as np

WORDS = [
    "猫", "狗", "老虎",
    "汽车", "自行车", "火车",
    "苹果", "香蕉", "面包",
    "Python", "算法", "数据库",
]

WORD_TO_ID = {word: i for i, word in enumerate(WORDS)}

EMBEDDINGS = np.array(
    [
        [0.95, 0.05, 0.02, 0.01],
        [0.90, 0.08, 0.03, 0.02],
        [0.80, 0.04, 0.01, 0.00],
        [0.02, 0.92, 0.04, 0.03],
        [0.03, 0.85, 0.05, 0.02],
        [0.01, 0.75, 0.04, 0.03],
        [0.02, 0.02, 0.94, 0.01],
        [0.01, 0.01, 0.90, 0.02],
        [0.01, 0.02, 0.84, 0.03],
        [0.01, 0.02, 0.02, 0.95],
        [0.00, 0.01, 0.01, 0.90],
        [0.02, 0.03, 0.01, 0.85],
    ],
    dtype=np.float64,
)


def lookup_vector(
    word: str,
    word_to_id: dict[str, int],
    matrix: np.ndarray,
) -> np.ndarray | None:
    """按词查一行向量；未知词返回 None，表结构不合法时抛出 ValueError。"""
    if matrix.ndim != 2:
        raise ValueError(f"matrix 必须是二维的，实际 shape 为 {matrix.shape}")

    token_count, _dimension = matrix.shape
    if token_count != len(word_to_id):
        raise ValueError(
            f"词表有 {len(word_to_id)} 个 ID，矩阵却有 {token_count} 行；二者必须一致"
        )

    row_id = word_to_id.get(word)
    if row_id is None:
        return None

    if row_id < 0 or row_id >= token_count:
        raise ValueError(
            f"词 {word!r} 的 ID 越界：{row_id}，有效范围是 0..{token_count - 1}"
        )

    return matrix[row_id].copy()


if __name__ == "__main__":
    print("词表大小:", len(WORDS))
    print("矩阵形状:", EMBEDDINGS.shape)

    for word in ["猫", "Python", "鲸鱼"]:
        vector = lookup_vector(word, WORD_TO_ID, EMBEDDINGS)
        print(f"{word!r} -> {vector}")
```

预期输出：

```text
词表大小: 12
矩阵形状: (12, 4)
'猫' -> [0.95 0.05 0.02 0.01]
'Python' -> [0.01 0.02 0.02 0.95]
'鲸鱼' -> None
```

NumPy 在打印数组时用空格分隔数字，不带 JavaScript 数组那样的逗号；数组本身仍然是有序数值序列。

### 把代码和 JavaScript 对上号

- `WORD_TO_ID = {word: i for i, word in enumerate(WORDS)}` 是字典推导式：`enumerate` 依次给出“下标、词”，于是得到 `"猫" → 0`、…、`"数据库" → 11`。效果类似用 `Object.fromEntries(...)` 建映射。
- `np.array([...], dtype=np.float64)` 把嵌套列表变成二维数值数组。`EMBEDDINGS.shape` 是 `(12, 4)`；也可以分别用 `len(EMBEDDINGS)` 得 12、`EMBEDDINGS.ndim` 得 2。`dtype` 是元素类型，这里统一用浮点数。
- `EMBEDDINGS[row_id]` 的返回形状是 `(4,)`，即一维向量。不要写成 `EMBEDDINGS[:, row_id]`：那是取所有行的第 `row_id` 个分量，得到长度 12 的一列。
- `raise ValueError("...")` 相当于抛出一个带错误信息的异常。`ValueError` 表示“传进来的值的结构或范围不对”；在调用处可用 `try ... except ValueError as error:` 接住并打印 `error`。
- `if __name__ == "__main__":` 里的代码只在直接运行文件时执行；别人用 `import` 引入 `lookup_vector` 时，不会顺带打印演示结果。

### 三个分支分别在防什么

`lookup_vector` 不是“查到就返回”这么简单，它要给出可预期的结果：

1. **表不是二维**：例如传进一个一维数组或三维数组，就不存在“一行一个 token 的 D 维向量”这个结构，直接报 `ValueError`。
2. **词表条目数与矩阵行数不一致**：即使查询的是“猫”，也拒绝继续。因为一个 ID 可能指向错位或不存在的一行，没查之前表就已经不可信。
3. **词表中没有这个词**：字典的 `.get(word)` 返回 `None`，函数就返回 `None`，表示这个简化词表不收录它。若改写成 `word_to_id[word]`，未知词会抛出 `KeyError`；两种接口都能设计，本课约定用 `None`，后面会继续沿用。

注意第 3 步写的是 `if row_id is None:`，不是 `if not row_id:`。“猫”的 ID 正好是 `0`；在 Python 里 `0` 和 `None` 都被当作假值。用真值判断会把“合法的第 0 行”误当成“没找到”。`is None` 只检查它是不是那个表示缺失的对象。

最后的 `.copy()` 让返回值成为该行的副本。后续若你修改取出来的向量，不会悄悄改掉原表；本课只是读取，所以结果数值相同。另有一个边界：当前函数检查了二维形状、行数和越界 ID，但**不检查所有 ID 是否唯一、连续，也不检查数值是否为 NaN**。行数相符不代表两行没有错位，下一段就会看到这种更隐蔽的问题。

## 常见错误及原因

| 写法或现象 | 为什么不对 | 怎样验证 |
|---|---|---|
| `EMBEDDINGS["猫"]` | NumPy 的行索引需要整数，不能直接使用字符串 | 先取 `WORD_TO_ID["猫"]`，确认是 0，再用它索引 |
| 用 `if not row_id:` 判断是否找到 | ID 为 0 的“猫”会走“未知词”分支 | 查询“猫”，期望得到 4 个数而不是 `None` |
| `EMBEDDINGS[:, 0]` 当作“猫”的向量 | 这是第 0 **列**，包含 12 个词在该维的值 | 打印 `.shape`：应为 `(4,)`，不是 `(12,)` |
| 每行数字个数不一样 | 无法组成规则的二维数值矩阵；新版 NumPy 会直接报错，某些旧环境则可能得到 `dtype=object` 的数组 | 检查 `EMBEDDINGS.dtype` 与 `EMBEDDINGS.shape`，应为浮点类型和 `(12, 4)` |
| 行列数仍然都对，但两行交换了却没更新词表 | 结构检查发现不了，函数会“成功地”返回错词的向量 | 用“猫”核对第 0 维是否为 0.95，并检查 `WORD_TO_ID["猫"] == 0` |
| 把这张表当作训练好的模型 | 这些数值是课程作者指定的；换掉数，查表结果当然跟着换，不能据此声称模型学会了语义 | 改动某一行再查询，观察返回只由表和映射决定 |

最后一条不是让你永远不要交换行，而是提醒：**ID 和行必须指向同一个词，程序没有自动理解“这一行原本是谁”的能力。**

## 练习：先预测，再验证

### 练习 1（基础）：读出结构

用上面的 `WORDS`、`WORD_TO_ID`、`EMBEDDINGS`，不运行代码先写出下面四项的结果，再打印核对：

1. `EMBEDDINGS.shape` 的两个数字各表示什么？
2. `WORD_TO_ID["猫"]` 与 `WORD_TO_ID["Python"]` 分别是多少？
3. `lookup_vector("猫", WORD_TO_ID, EMBEDDINGS)` 返回几个数，值是什么？
4. 查询“鲸鱼”为什么不是报错，而是 `None`？如果把 `if row_id is None` 改成 `if not row_id`，哪次查询会出问题？

自查方法：第 1 题的两个数字应分别对应 `V` 和 `D`；第 3 题的向量应等于矩阵第 0 行，而不是第 0 列。

<details>
<summary>查看练习 1 的预期结果与答案</summary>

预期结果：形状是 `(12, 4)`；两个 ID 是 `0` 和 `9`；“猫”返回 `[0.95 0.05 0.02 0.01]`；“鲸鱼”返回 `None`。

```python
print(EMBEDDINGS.shape)                                  # (12, 4)
print(WORD_TO_ID["猫"], WORD_TO_ID["Python"])            # 0 9
print(lookup_vector("猫", WORD_TO_ID, EMBEDDINGS))        # [0.95 0.05 0.02 0.01]
print(lookup_vector("鲸鱼", WORD_TO_ID, EMBEDDINGS))      # None
```

12 是词表大小 `V`（有 12 行），4 是每个向量的维度 `D`（每行有 4 个数）。“鲸鱼”不在字典中，`.get` 返回 `None`，函数就按约定返回 `None`。若写成 `if not row_id:`，“猫”的 ID 0 会被误判为缺失，于是返回 `None`；所以必须用 `if row_id is None:`。

</details>

### 练习 2（变化）：把表从 12 行扩到 13 行

把“飞机”追加为第 13 个词，给它一个四维向量 `[0.04, 0.88, 0.02, 0.01]`，并相应扩展矩阵。然后：

1. 打印新表的形状和“飞机”的 ID，并分别查询“飞机”和“猫”。
2. 复制一份 `WORD_TO_ID`，只从副本里删掉“面包”的 ID，不删矩阵行。用这张“缺一个 ID 的表”查询“猫”，观察并解释结果。

自查方法：旧词“猫”的返回不应因追加而改变；第 2 步不是静默返回 `None`，而是应看到一条指出数量不一致的 `ValueError`。

<details>
<summary>查看练习 2 的预期结果与答案</summary>

预期输出：

```text
(13, 4)
12
[0.04 0.88 0.02 0.01]
[0.95 0.05 0.02 0.01]
词表有 11 个 ID，矩阵却有 12 行；二者必须一致
```

参考答案：

```python
plane = [0.04, 0.88, 0.02, 0.01]

words_with_plane = WORDS + ["飞机"]
ids_with_plane = {word: i for i, word in enumerate(words_with_plane)}
matrix_with_plane = np.vstack([EMBEDDINGS, [plane]])

print(matrix_with_plane.shape)                          # (13, 4)
print(ids_with_plane["飞机"])                           # 12
print(lookup_vector("飞机", ids_with_plane, matrix_with_plane))
print(lookup_vector("猫", ids_with_plane, matrix_with_plane))

broken_ids = WORD_TO_ID.copy()
del broken_ids["面包"]  # 现在有 11 个条目，但矩阵仍有 12 行

try:
    lookup_vector("猫", broken_ids, EMBEDDINGS)
except ValueError as error:
    print(error)  # 词表有 11 个 ID，矩阵却有 12 行；二者必须一致
```

`np.vstack` 把两个“按行排列的数组”上下拼起来；`[plane]` 是一行，所以矩阵从 `(12, 4)` 变成 `(13, 4)`。追加到末尾后，旧词的行号不变，新词拿到 ID 12。“飞机”的 4 个数正好匹配要求，因此能正常查出。

`WORD_TO_ID.copy()` 是词典的浅复制；`del broken_ids["面包"]` 只改副本，原词表不受影响。查询“猫”仍然抛出 `ValueError`，是因为函数在查词**之前**先检查行数：词表只剩 11 个 ID，矩阵却有 12 行，无法保证 ID 与行对齐。这个问题比“未知词”严重，不能被当作 `None` 悄悄吞掉。

</details>

### 可选挑战：交换两行却保持行数不变

把矩阵第 0 行和第 1 行交换，但不改 `WORD_TO_ID`。查询“猫”和“狗”，它们分别会拿到谁原来的向量？再写出一种正确的同步修改方式，让这两个词仍返回原来的向量。

自查方法：只交换行时，形状仍是 `(12, 4)`，行数仍等于 12，所以你的函数不会报错；要证明它“张冠李戴”，得看返回的数值。

<details>
<summary>查看挑战的答案</summary>

```python
matrix_swapped = EMBEDDINGS.copy()
matrix_swapped[[0, 1]] = matrix_swapped[[1, 0]]

print(lookup_vector("猫", WORD_TO_ID, matrix_swapped))  # 狗的 [0.9  0.08 0.03 0.02]
print(lookup_vector("狗", WORD_TO_ID, matrix_swapped))  # 猫的 [0.95 0.05 0.02 0.01]

ids_swapped = WORD_TO_ID.copy()
ids_swapped["猫"], ids_swapped["狗"] = 1, 0

print(lookup_vector("猫", ids_swapped, matrix_swapped))  # 猫的原始向量
print(lookup_vector("狗", ids_swapped, matrix_swapped))  # 狗的原始向量
```

第 0 行现在是原来的“狗”，而 `WORD_TO_ID["猫"]` 仍是 0，所以“猫”会查到狗的向量；反过来也一样。函数只能发现结构问题，不能替你判断数值是否对应正确词义。

若确实要交换这两行，必须同时让“猫”指向第 1 行、“狗”指向第 0 行；上面的 `ids_swapped` 就是把两个 ID 对调。更常见的稳妥做法是：只在一个地方按固定顺序重建 `WORDS`、`WORD_TO_ID` 和矩阵，避免手工交换两份数据而忘记同步。

</details>

## 检查点与下一课

合上代码，确认你能做到：

- [ ] 对任意 `(V, D)` 表，说清 `V` 是 token 数、`D` 是每个向量的分量数；指出词“面包”的索引表达式是 `EMBEDDINGS[WORD_TO_ID["面包"]]`，结果为 `[0.01 0.02 0.84 0.03]`。
- [ ] 独立写出 `lookup_vector`，并说明正常返回、未知词返回 `None`、矩阵非二维或行数不符时抛出 `ValueError` 这三种可观察结果。
- [ ] 解释为什么 ID 为 0 时不能用 `if row_id:`，以及为什么交换两行后行数检查发现不了错位。
- [ ] 用自己的话说出：本课的表是人工固定数值，**查表只是取回已有向量**；“实现查表”不等于“训练出会理解语义的模型”，也不能拿这张表证明真实语义能力。

现在你已经能把每个词变成一行数。下一课要回答：**拿到两行数后，怎样用 NumPy 判断它们的方向有多接近？** 你会先手算点积与向量长度，再实现 `cosine_similarity(a, b)`，并检查零向量、维度不一致等必须拒绝的情况。