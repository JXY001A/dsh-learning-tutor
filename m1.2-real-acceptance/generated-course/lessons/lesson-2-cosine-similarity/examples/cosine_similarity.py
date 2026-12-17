import numpy as np

# 与第 1 课完全相同的主表和 lookup_vector：一张 12×4 的人工教学向量表。
# 这些数不是训练得到的 Embedding，四个主题维度也不代表真实语义空间。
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


def cosine_similarity(a: np.ndarray, b: np.ndarray) -> float:
    """计算两个一维同维向量的余弦相似度，返回 float。

    维度不同、不是一维或任一向量为零向量时，抛出 ValueError。
    """
    # 像 TS 里把数组参数统一成 number[]：list / ndarray 都接收，
    # 并统一成 float64，避免整数和浮点数混算时出现意外类型。
    a = np.asarray(a, dtype=np.float64)
    b = np.asarray(b, dtype=np.float64)

    # 先检查形状，再做任何逐分量运算。
    # 一行向量应为一个维度为 1、形状为 (D,) 的数组，而不是 (1, D) 或 (D, 1)。
    if a.ndim != 1 or b.ndim != 1:
        raise ValueError(
            f"a 和 b 都必须是一维向量，实际 shape 分别是 {a.shape} 和 {b.shape}"
        )

    # 在都是一维的前提下，shape 相同就等于分量个数 D 相同。
    if a.shape != b.shape:
        raise ValueError(
            f"a 和 b 的 shape 必须相同，实际分别是 {a.shape} 和 {b.shape}"
        )

    # np.linalg.norm 在一维数组上计算 L2 长度：sqrt(sum(x²))。
    norm_a = float(np.linalg.norm(a))
    norm_b = float(np.linalg.norm(b))

    # 零向量的长度是 0。它没有方向，且公式的分母会变成 0；
    # 这不是“相似度为 0”，而是没有定义，必须明确报错。
    if norm_a == 0.0 or norm_b == 0.0:
        raise ValueError("零向量没有方向，不能计算余弦相似度")

    # 与 JS 的 reduce 相同：对应位置相乘，最后求和。
    # 一维向量的 np.dot 返回一个标量，用 float 转成普通 Python 浮点数。
    dot = float(np.dot(a, b))

    # 余弦 = 点积 ÷（a 的长度 × b 的长度）。
    score = dot / (norm_a * norm_b)

    # 浮点运算可能把理论上的 1 算成 1.0000000000000002。
    # clip 把它限制在 [-1, 1]，相当于 Math.min(1, Math.max(-1, score))。
    # 它只处理舍入越界，不能修复 nan，也不能代替前面的零向量检查。
    return float(np.clip(score, -1.0, 1.0))


if __name__ == "__main__":
    # 独立探针：只用来检查公式性质，不是新的主表，也不代表真实语义。
    a = np.array([1.0, 2.0])
    b = np.array([2.0, 4.0])     # a 的正数倍：同向
    c = np.array([-2.0, 1.0])    # 与 a 垂直
    o = np.array([-1.0, -2.0])   # a 的相反数：反向
    zero = np.array([0.0, 0.0])

    print(f"cos(a, b) = {cosine_similarity(a, b):.6f}")
    print(f"cos(a, c) = {cosine_similarity(a, c):.6f}")
    print(f"cos(a, o) = {cosine_similarity(a, o):.6f}")

    # 把 b 整体放大 10 倍：点积从 10 变 100，余弦不变。
    b_scaled = b * 10
    print("a·b =", float(np.dot(a, b)))
    print("a·(10b) =", float(np.dot(a, b_scaled)))
    print(f"cos(a, 10b) = {cosine_similarity(a, b_scaled):.6f}")

    # 两种必须拒绝的输入，展示 ValueError 的可读消息。
    for label, other in [
        ("零向量", zero),
        ("维度不同", np.array([1.0, 2.0, 3.0])),
    ]:
        try:
            cosine_similarity(a, other)
        except ValueError as error:
            print(f"{label}: {error}")

    # 复用上一课的查表函数读取同一张主表；行序和数值未改。
    cat = lookup_vector("猫", WORD_TO_ID, EMBEDDINGS)
    dog = lookup_vector("狗", WORD_TO_ID, EMBEDDINGS)
    assert cat is not None and dog is not None
    print(f"cos(猫, 狗) = {cosine_similarity(cat, dog):.6f}")
