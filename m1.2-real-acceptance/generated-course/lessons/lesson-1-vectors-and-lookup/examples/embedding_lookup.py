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
