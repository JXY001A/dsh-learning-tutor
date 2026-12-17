# 先把词变成编号：词表与 Token ID

## 学习目标

词向量查表不能直接拿字符串 `"cat"` 当行号。必须先把文本切成 token，再按一份固定词表把每个 token 换成整数 **token ID**。本课只做这一步，学完你能：

- 解释 token、词表、token ID、OOV 和 `<unk>`；
- 从 3 条短句构建词表，并把新句子编码成 ID 序列；
- 用断言检查序列长度、ID 范围和未知词处理。

> 本课得到的是 ID 序列，还不是向量。下一课才会把 ID 当作行号，从嵌入矩阵里取出向量。

## 1. 先给文本定一条切分规则

**token** 是处理文本时采用的一个单位。真实系统通常会把文本切成子词；本课只需要一条清楚、可重复的规则：

**转小写 → 按空白切分。**

```python
def tokenize(text: str) -> list[str]:
    return text.lower().split()
```

- `text.lower()` 把 `"CAT"` 变成 `"cat"`，避免同一个词因大小写不同被当成两个词。
- `.split()` 按空白字符切分，并处理连续空格。

```python
print(tokenize("A  CAT sees a dog"))
# ['a', 'cat', 'sees', 'a', 'dog']
```

这句话有 **5 个 token**，但只有 4 个不同的 token，因为 `a` 出现了两次。

这里的关键词是“规则固定”。本课的语料没有标点；如果以后输入 `"dog."`，按当前规则得到的 token 是 `"dog."`，而不是 `"dog"`。这不是 bug，而是约定。构建词表和编码句子必须使用同一个 `tokenize()`。

## 2. 用词表把 token 变成整数 ID

这份语料只有 3 句：

```python
corpus = [
    "a cat sees a dog",
    "a dog sees a cat",
    "a bird sees a cat",
]
```

**词表（vocabulary）** 为每个不同的 token 分配一个唯一的整数 **token ID**。它像前端里的 `Map<string, number>`，`id_to_token` 则是反向的 `Map<number, string>`。

本课采用两条约定：

1. 特殊 token `<unk>` 占用 ID `0`，表示未知词；
2. 其余 token 按字母顺序编号，让每次运行的结果都可预测。

```python
def build_vocab(corpus: list[str]) -> dict[str, int]:
    unique_tokens = sorted({token for line in corpus for token in tokenize(line)})
    vocab = {"<unk>": 0}
    for token in unique_tokens:
        if token not in vocab:
            vocab[token] = len(vocab)
    return vocab
```

集合推导式 `{...}` 去掉重复 token，`sorted(...)` 固定顺序；循环再把它们依次变成 ID。对我们这份语料，结果如下：

| ID | token |
|---:|---|
| 0 | `<unk>` |
| 1 | `a` |
| 2 | `bird` |
| 3 | `cat` |
| 4 | `dog` |
| 5 | `sees` |

共 5 个普通 token，加上 `<unk>`，所以词表大小 **V = 6**，合法 ID 是 `0` 到 `5`。注意：`len(corpus)` 是 3，而 `V` 是 6；两者不是一回事。

请把 ID 当作数据库主键或数组下标，**不要当成分数**。`dog` 的 ID 是 4，不代表它比 ID 为 3 的 `cat` 更大、更重要，或更接近 ID 为 5 的 `sees`。换一种排序规则，它们会全部换号。数字在这里只负责“是哪一行”。

有时也需要由 ID 找回 token：

```python
id_to_token = {idx: token for token, idx in vocab.items()}
print(id_to_token[3])  # cat
```

## 3. 编码句子：遇到没见过的词

`encode()` 接收一句新文本和一份已经建好的词表：

- 如果 token 在词表里，返回它的 ID；
- 如果不在，就返回 `<unk>` 的 ID。

词表外的 token 叫 **OOV（Out-Of-Vocabulary，未登录词）**。`<unk>` 是 unknown 的缩写，它是一个真正放在词表里的特殊 token。

```python
def encode(text: str, vocab: dict[str, int]) -> list[int]:
    unk_id = vocab["<unk>"]
    return [vocab.get(token, unk_id) for token in tokenize(text)]
```

`vocab.get(token, unk_id)` 的意思是：找到 `token` 就返回对应 ID，找不到就返回 `unk_id`，不会抛出 `KeyError`。

```python
print(encode("a cat sees a dog", vocab))
# [1, 3, 5, 1, 4]

print(encode("a cat sees a robot", vocab))
# [1, 3, 5, 1, 0]
```

第二句里的 `robot` 不在词表中，因此最后一个位置得到 `0`。**编码阶段不要悄悄把 `robot` 加进词表**：那会改变 ID 分配，也会让“未知词处理”消失。我们保留原句的 token 数量，只把无法识别的 token 映射到一个已知 ID。

可以用断言做三个自检：

```python
ids = encode("a cat sees a robot", vocab)
assert len(ids) == len(tokenize("a cat sees a robot"))  # 没漏词、没多词
assert all(0 <= i < len(vocab) for i in ids)            # 每个 ID 都是合法下标
assert ids[-1] == vocab["<unk>"]                          # 未知词确实走了兜底
```

`all(...)` 在括号中所有条件都为真时才通过；断言失败会抛出 `AssertionError`，比只靠眼睛检查更可靠。

## 4. 组装完整脚本并核对预期输出

把下面的代码保存为 `vocab_basics.py`；配套文件 `examples/vocab_basics.py` 的内容与此相同。

```python
corpus = [
    "a cat sees a dog",
    "a dog sees a cat",
    "a bird sees a cat",
]


def tokenize(text: str) -> list[str]:
    return text.lower().split()


def build_vocab(corpus: list[str]) -> dict[str, int]:
    unique_tokens = sorted({token for line in corpus for token in tokenize(line)})
    vocab = {"<unk>": 0}
    for token in unique_tokens:
        if token not in vocab:
            vocab[token] = len(vocab)
    return vocab


def encode(text: str, vocab: dict[str, int]) -> list[int]:
    unk_id = vocab["<unk>"]
    return [vocab.get(token, unk_id) for token in tokenize(text)]


if __name__ == "__main__":
    vocab = build_vocab(corpus)
    id_to_token = {idx: token for token, idx in vocab.items()}

    print("vocab:", vocab)
    print("V:", len(vocab))

    for text in [
        "a cat sees a dog",
        "a cat sees a robot",
        "A  CAT sees a dog",
    ]:
        ids = encode(text, vocab)
        print(text, "->", ids, "->", [id_to_token[i] for i in ids])
        assert len(ids) == len(tokenize(text))
        assert all(0 <= i < len(vocab) for i in ids)
```

预期输出：

```text
vocab: {'<unk>': 0, 'a': 1, 'bird': 2, 'cat': 3, 'dog': 4, 'sees': 5}
V: 6
a cat sees a dog -> [1, 3, 5, 1, 4] -> ['a', 'cat', 'sees', 'a', 'dog']
a cat sees a robot -> [1, 3, 5, 1, 0] -> ['a', 'cat', 'sees', 'a', '<unk>']
A  CAT sees a dog -> [1, 3, 5, 1, 4] -> ['a', 'cat', 'sees', 'a', 'dog']
```

最后一行说明：大小写和多余空格不会改变编码，因为两条输入先经过同一个 `tokenize()`。

> 说明：示例在生成时未实际运行；以上是依据代码和规则写出的预期结果。请在自己的终端运行并逐项核对。

## 5. 常见错误及原因

- **直接写 `vocab[token]`。** 遇到 OOV 会抛出 `KeyError`。改用 `vocab.get(token, vocab["<unk>"])`，明确提供兜底 ID。
- **编码时顺手把新词加入词表。** 这会让同一份词表在不同句子之后含义发生变化，后续查到的行号和向量表对不上。本课中，词表建好后只读；遇到新词一律映射到 `<unk>`。
- **把整句当成词表里的一个键。** 我们查的是 token 级的词表，所以要先 `tokenize()`，再逐词查 ID。
- **建词表和编码时用了不同的大小写或标点规则。** 例如编码时忘了 `lower()`，`"Cat"` 就查不到 `"cat"`，只能得到 `<unk>`。
- **把 `V` 算错。** `V = len(vocab) = 不同 token 数 + 1`，那个 `1` 是 `<unk>`。本课 3 句话得到 V=6，不是 3。
- **把 ID 当成可比较的数值。** ID 是类别标签；`4` 和 `3` 的差没有“语义距离”的含义。词与词是否相似是下一课之后才会讨论的事。
- **ID 的上下界写成 `0 <= i <= len(vocab)`。** 最大合法 ID 是 `V - 1`。本课应该检查 `0 <= i < 6`。

## 6. 练习

先不要展开答案。请新建 `vocab_practice.py`，用本课的 3 条语料完成：

1. 实现 `tokenize()`、`build_vocab()` 和 `encode()`，并生成 `id_to_token`。
2. 为下面两句生成 ID 序列，并还原成 token 来看是否符合预期：
   - `"a robot sees a bird"`
   - `"A DOG sees a cat"`
3. 用长度断言和范围断言检查两条结果。
4. 用一句话解释：为什么 `dog` 的 ID 是 4，并不代表它比 `cat`“更大”或“更重要”？

**先自查**：词表大小应为 6；两条编码分别是 `[1, 0, 5, 1, 2]` 和 `[1, 4, 5, 1, 3]`，长度都为 5。若不一致，先检查是否漏了 `<unk>`、是否按字母排序，以及大小写是否统一。

<details>
<summary>查看练习参考答案与解释</summary>

```python
vocab = build_vocab(corpus)
id_to_token = {idx: token for token, idx in vocab.items()}

for text in ["a robot sees a bird", "A DOG sees a cat"]:
    ids = encode(text, vocab)
    assert len(ids) == len(tokenize(text))
    assert all(0 <= i < len(vocab) for i in ids)
    print(ids, [id_to_token[i] for i in ids])
```

预期输出：

```text
[1, 0, 5, 1, 2] ['a', '<unk>', 'sees', 'a', 'bird']
[1, 4, 5, 1, 3] ['a', 'dog', 'sees', 'a', 'cat']
```

- `robot` 不在词表中，所以第二位（从 0 数起）是 `0`，还原后是 `<unk>`。
- `A` 和 `DOG` 先转成小写，因此与词表中的 `a`、`dog` 匹配。
- ID 是词表给 token 的唯一编号；编号大小和顺序由我们的排序约定决定，不表达词义、重要性或距离。换一种排序，`cat` 和 `dog` 的编号可能都会改变。

</details>

## 7. 检查点与自查

合上教程，回答下面三题，再展开答案。

1. 使用本课词表，写出 `"a cat sees a dog"` 的 ID 序列。
2. 为什么 `dog` 的 ID 是 4，不能说明它比 `cat` 的 ID 3“更大”或“更重要”？
3. `<unk>` 在“构建词表”和“编码新句子”时分别承担什么作用？如果词表里没有它，会有什么问题？

<details>
<summary>查看检查点答案</summary>

1. ID 序列是 `[1, 3, 5, 1, 4]`，依次对应 `a`、`cat`、`sees`、`a`、`dog`。
2. ID 只是一个类别标签或行号。`4` 比 `3` 大只是排序造成的结果，不是语义上的强弱、大小或相似度。
3. 构建词表时，先为 `<unk>` 保留一个固定且合法的 ID（本课是 0）；编码新句子时，遇到词表外 token 就返回这个 ID。若没有它，就必须临时处理 OOV，或者让不存在的词导致查找失败；后续也无法给未知词稳定地分配同一行。

</details>

**达标标准**：你能独立得到 `[1, 3, 5, 1, 4]`，并用“映射约定”而不是“数值大小”解释 ID，还能说出 `<unk>` 如何把未知词留在合法范围内。

## 8. 回顾与下一课

这一课你完成了三步：**按固定规则切 token → 用固定词表分配 ID → 把整句编码成 ID 序列**。记住两个边界：

- ID 是词表分配的唯一编号，不是向量，也不自带语义；
- 新词用 `<unk>` 兜底，词表一经用于编码就保持不变。

下一课会把这些 ID 当作 NumPy 嵌入矩阵的行号：如果矩阵形状是 `V × D`，那么 `E[id]` 就取出该 token 的 D 维向量，`E[ids]` 则取出一整句的向量矩阵。本课写好的 `vocab` 和 `encode()` 会直接复用。