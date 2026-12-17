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
