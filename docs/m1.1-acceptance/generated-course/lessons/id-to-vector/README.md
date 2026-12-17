# Embedding 是一张带形状的字典：用 NumPy 取出一行向量

这一课只解决一个问题：**程序拿到 Embedding 以后，它究竟存了什么，又是怎样从一个词取出对应向量的？**

学完这一课，你应该能够：

- 解释 token、token ID、词表、向量、维度和 Embedding 矩阵之间的关系；
- 用 NumPy 创建一个 3 × 4 的小矩阵，并读出它的 `shape`；
- 用“先查词表、再按 ID 取行”的方式拿出一个词向量，并区分 `(4,)` 和 `(3, 4)` 这两种形状。

准备一个能运行 Python 3 和 NumPy 的环境。如果还没有安装 NumPy，可以先在终端运行 `python3 -m pip install numpy`，再运行 `python3` 确认可以正常 `import numpy`。本课把 Embedding 矩阵当作已经给定的数据，不涉及训练模型，也不要求线性代数基础。

## 1. 两次映射：从 `"cat"` 到一行数字

模型处理文本时，先把文本切成一段段可处理的单位，每个单位叫作一个 **token**。真实模型里的 token 可能是单词、单词的一部分或标点；为了把注意力放在查表上，本课的 token 都是完整单词，例如 `"cat"`、`"dog"` 和 `"apple"`。

模型真正存下来的向量是一组数字，而数字数组用位置来取元素。于是，从一个词到向量要经过两次映射：

1. 用**词表**把 token 换成整数 **token ID**；
2. 用这个 ID 作为行号，从 **Embedding 矩阵**中取出对应的一行。

这两步可以先写成一张小“地址表”。在 Python 中，这种“键对应值”的结构正好可以用字典表示：

```python
vocabulary = {"cat": 0, "dog": 1, "apple": 2}
```

如果你熟悉 JavaScript，它很像 `const vocabulary = { cat: 0, dog: 1, apple: 2 }`；在 Python 里，访问方式同样是 `vocabulary["cat"]`。

这里的 `0`、`1`、`2` 不是分数，也不表示 `cat` 比 `dog` 更“小”或更相似。它们只是**行的位置**。整个查表路径可以记成：

```text
"cat" --词表--> 0 --矩阵索引--> embedding_matrix[0] --> 一行 4 个数字
```

## 2. 向量、维度与 Embedding 矩阵

**向量**就是一列有顺序的、固定长度的数字。向量里一个位置上的数字叫作一个分量；分量的个数叫作**维度**。下面每个词用 4 个数字表示，所以我们说它的向量维度是 4。至于每一位究竟对应什么特征，不必由人手工命名；这里的数字只用来演示表的布局。

把所有 token 的向量一行一行叠起来，就得到一张二维表，叫作 **Embedding 矩阵**。本课使用下面这张 3 行、4 列的手工小表：

| 行号（也是 ID） | token | 第 0 维 | 第 1 维 | 第 2 维 | 第 3 维 |
| --- | --- | ---: | ---: | ---: | ---: |
| 0 | cat | 0.2 | -0.4 | 0.7 | 0.1 |
| 1 | dog | -0.3 | 0.5 | 0.2 | -0.6 |
| 2 | apple | 0.8 | 0.1 | -0.2 | 0.4 |

行号与词表中的 ID 对上，是建表时定下的约定：**一个词在哪一行，由它在词表中的 ID 决定**。如果交换了矩阵的两行却忘了更新词表，那么同一个 `"cat"` 就会取到另一行。真实词表可能有成千上万行，向量也可能有更多维，但查表方法不变。

矩阵的形状记作 `(行数, 列数)`。这张表是 `(3, 4)`：3 个词，每个词 4 个数字。更一般地，一个保存了 R 个 token、每个向量有 D 维的矩阵，形状就是 `(R, D)`。

> 这里的所有小数都是为教学手工设定的“玩具向量”，不是从语料中训练出来的结果。它们适合练习取数、看形状，但不能据此断言 `cat` 和 `apple` 在语义上真的接近。

## 3. 用 NumPy 取出 `cat` 的向量

NumPy 的数组对象 `ndarray` 可以把嵌套列表当成矩阵，还提供 `shape` 属性。新建一个 `first_lookup.py`，写入下面的完整代码：

```python
import numpy as np

# 词表：token -> 行号（ID）
vocabulary = {"cat": 0, "dog": 1, "apple": 2}

# 微型 Embedding 矩阵：第 i 行对应词表中 ID 为 i 的 token
embedding_matrix = np.array([
    [0.2, -0.4, 0.7, 0.1],   # ID 0: cat
    [-0.3, 0.5, 0.2, -0.6],  # ID 1: dog
    [0.8, 0.1, -0.2, 0.4],   # ID 2: apple
])

cat_id = vocabulary["cat"]
cat_vector = embedding_matrix[cat_id]

print("cat 的 ID:", cat_id)
print("整个矩阵的 shape:", embedding_matrix.shape)
print("cat 向量的 shape:", cat_vector.shape)
print("cat 向量:", cat_vector.tolist())
```

在终端运行 `python3 first_lookup.py`（如果你的系统用 `python` 命令，则运行 `python first_lookup.py`）。运行后应看到：

```text
cat 的 ID: 0
整个矩阵的 shape: (3, 4)
cat 向量的 shape: (4,)
cat 向量: [0.2, -0.4, 0.7, 0.1]
```

这里用 `.tolist()` 只是为了把作为 NumPy 数组的向量打印成更像 JavaScript 数组的样子，方便阅读；`cat_vector` 本身仍然是 NumPy 数组，所以后面可以直接读它的 `shape`。

逐行看，代码做了这些事：

- `import numpy as np` 给 NumPy 起了常用简称 `np`。
- `np.array([...])` 把嵌套列表中每一个内层列表当作矩阵的一行。这里有三行，每行四个数，所以形状是 `(3, 4)`。
- `vocabulary["cat"]` 先得到整数 `0`。这不是省略了一步，而是两段映射中的第一段。
- `embedding_matrix[0]` 取出第 0 行。这里沿用了 JavaScript 数组的习惯：**行索引从 0 开始**。
- 整张表有两个轴，所以 `embedding_matrix.shape` 是 `(3, 4)`；取出的一行只有一个轴，轴上有 4 个数字，所以 `cat_vector.shape` 是 `(4,)`。括号里的逗号表示这是只含一个元素的形状元组。

你可以继续验证：`vocabulary["apple"]` 是 `2`，所以 `embedding_matrix[vocabulary["apple"]]` 应当得到 `[0.8, 0.1, -0.2, 0.4]`；`embedding_matrix[vocabulary["dog"]]` 应当得到 `[-0.3, 0.5, 0.2, -0.6]`。注意，我们并没有让 NumPy 搜索哪个词在哪个位置，而是先用词表得到地址，再直接按位置取行。这就是这里所说的**查表**。

## 4. 常见错误与容易混淆的地方

| 你可能会这样写 | 会发生什么 | 原因与正确做法 |
| --- | --- | --- |
| `embedding_matrix["cat"]` | NumPy 报 `IndexError`，说明整数索引才是有效的行索引（具体提示文字可能随版本不同） | 矩阵的行只有位置，没有单词这个键。先用 `vocabulary["cat"]` 得到整数 `0`，再写 `embedding_matrix[0]`。 |
| `embedding_matrix[3]` | `IndexError`，提示索引 3 超出了大小为 3 的第 0 个轴 | 3 行矩阵的有效行索引只有 `0`、`1`、`2`。`apple` 的 ID 是 2，对应第 **2** 行，也就是从 1 开始数的第 3 行；索引和“第几个”相差 1 并不是错误。 |
| `vocabulary["bird"]` | `KeyError: 'bird'` | 词表字典里没有 `"bird"` 这个键，因此连 ID 都没有得到，还没走到矩阵索引这一步。这里的词表是手工写死的，目前没有未知词回退策略。 |
| 认为矩阵形状是 `(4, 3)` | 把行和列读反了 | 先看外层：外层有 3 行；再看每行：每行有 4 个分量。因此是 `(3, 4)`。 |
| 认为 `cat_vector.shape` 也应该是 `(3, 4)` 或 `(1, 4)` | 把单个向量和整张矩阵混淆了，或是把单行看成了二维批量 | `embedding_matrix[0]` 已经取出了一个一维向量，形状是 `(4,)`。请把“整张表有多少行”和“一行有多长”分开理解。 |
| 把 `cat` 的四个数当成四个已经命名的语义维度 | 对玩具向量赋予过多含义 | 本表数值是手工设定的。它们只用于演示数据布局，并不保证语义性质。 |

还有一个容易忽略的约定：**词表与矩阵必须一起维护**。如果新增一个词，就要给它一个不冲突的 ID，并在矩阵的同一行放入它的向量；只改一边，查表结果就会错位。

## 5. 练习：自己搭一张 3 × 4 的查找表

现在轮到你亲手建表。请在 `lookup_practice.py` 中完成：

1. 导入 NumPy，沿用词表 `{"cat": 0, "dog": 1, "apple": 2}`。
2. 自己设计一个 3 × 4 的玩具 `embedding_matrix`：3 行，每行 4 个数字，三行的数值不要完全相同。写代码之前，先用注释预测：`cat` 和 `apple` 会取到哪几个数？这两个向量的形状是什么？整个矩阵的形状是什么？
3. 用 `vocabulary` 查出 ID，再取出并打印 `cat`、`apple`、`dog` 三个词向量和各自的 `shape`，以及整个矩阵的 `shape`。和你的预测比较。
4. 最后运行 `print(vocabulary["bird"])`，观察错误发生在哪一步、异常的名字是什么。

**先自查，再展开答案：**

- 整个矩阵的形状是 `(3, 4)`，三个词向量的形状都应是 `(4,)`。
- 打印出的 `cat` 数值必须与你矩阵的第 0 行完全相同，`dog` 对应第 1 行，`apple` 对应第 2 行；不能只做到“长度一样”。
- 查询 `"bird"` 时应在词表这一步得到 `KeyError`，而不是在矩阵索引处得到 `IndexError`。
- 你应该能解释：为什么输出里 `apple` 的 ID 是 2，却对应视觉上的第三行？

<details>
<summary>查看参考答案与预期输出</summary>

下面是一份可运行的参考答案。矩阵里的数字是示例，你设计的不同数值也可以，只要形状和“ID 对应行”的关系正确。

```python
import numpy as np

vocabulary = {"cat": 0, "dog": 1, "apple": 2}

embedding_matrix = np.array([
    [1.0, 0.2, 0.0, -0.5],   # ID 0: cat
    [0.0, 0.8, -0.3, 0.4],   # ID 1: dog
    [-0.6, 0.1, 0.9, 0.0],   # ID 2: apple
])

# 运行前预测：cat 是第 0 行，apple 是第 2 行，dog 是第 1 行；向量形状均为 (4,)
cat_vector = embedding_matrix[vocabulary["cat"]]
apple_vector = embedding_matrix[vocabulary["apple"]]
dog_vector = embedding_matrix[vocabulary["dog"]]

print("cat:", cat_vector.tolist(), cat_vector.shape)
print("apple:", apple_vector.tolist(), apple_vector.shape)
print("dog:", dog_vector.tolist(), dog_vector.shape)
print("整个矩阵:", embedding_matrix.shape)

print("bird:", vocabulary["bird"])
```

运行后，最后一行抛出异常之前，应输出：

```text
cat: [1.0, 0.2, 0.0, -0.5] (4,)
apple: [-0.6, 0.1, 0.9, 0.0] (4,)
dog: [0.0, 0.8, -0.3, 0.4] (4,)
整个矩阵: (3, 4)
```

随后程序抛出 `KeyError: 'bird'`，程序在词表处停下，不会执行到矩阵索引。`apple` 的 ID 是 2，而行索引从 0 开始，所以它是索引 2 的那一行，也就是第 3 行。如果你把第 0 行与第 2 行交换，就必须同时调整词表里的 ID，否则 `cat` 会拿到原来的 `apple` 行。

</details>

## 6. 本课检查点与下一课

合上教程前，请确认自己能做到：

- **能解释**：为什么查 Embedding 不能直接拿单词字符串去索引矩阵，而要先经过词表？一句话，词表把字符串翻译成整数行地址，矩阵按行地址保存向量。
- **能预测**：如果有 100 个词、每个词的向量有 8 个维度，那么矩阵形状是 `(100, 8)`，取出一个词后向量形状是 `(8,)`。注意这不是 `(100,)`，也不是每个词都占 8 行。
- **能动手**：用 `embedding_matrix[vocabulary[token]]` 取出一个向量，不靠打印整张表来找答案；并知道 `KeyError` 与 `IndexError` 分别表示词表找不到词、行索引超出范围。

本课的关键句是：**词表保存整数地址，Embedding 矩阵保存每个地址对应的一行向量。** 你取出的 `[0.2, -0.4, 0.7, 0.1]` 已经是一个向量，但现在还只知道它“在那里”，不知道哪些向量彼此更接近。

下一课会接着这一杯向量往下走：用点积、向量长度和余弦相似度比较方向，并从若干候选中找出与查询向量最接近的那些。到那时，我们会复用本课的小表、词表和取行方法；本课先把“查得到、形状对”做扎实。