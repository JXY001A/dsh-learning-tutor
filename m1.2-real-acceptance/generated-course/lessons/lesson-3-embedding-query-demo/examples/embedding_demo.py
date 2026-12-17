import numpy as np

# 三课共用的主表：12 个词 × 4 维。
# 这是作者人为设定的教学向量，不是训练得到的 Embedding，也不代表真实语义。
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


if __name__ == "__main__":
    for query in ["猫", "Python", "面包"]:
        results = search_similar(query, 3, WORDS, WORD_TO_ID, EMBEDDINGS)
        print(f"\n查询：{query}（排除自身，Top-3）")
        for rank, (word, score) in enumerate(results, start=1):
            # 只在显示时保留 6 位小数；results 中的 score 仍是原始 float。
            print(f"{rank}. {word}  {score:.6f}")
