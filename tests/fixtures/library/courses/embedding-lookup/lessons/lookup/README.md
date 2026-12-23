# 第 2 课｜用词 ID 查找向量

拿到 ID 后，一次按行索引就能取出对应的向量。

## 本课目标

- 写出 lookup(E, ids)
- 预测结果的行数与列数

## 步骤 1 · 按行索引

`E[ids]` 会按 ids 的顺序依次取出多行，重复的 ID 会取出同一行。

```python
def lookup(E, ids):
    return E[ids]
```

## 检查点

`lookup(E, [2, 0, 2]).shape` 应为 `(3, 3)`。
