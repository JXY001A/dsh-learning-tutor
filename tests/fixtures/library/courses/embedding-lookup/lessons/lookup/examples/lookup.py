import numpy as np

E = np.array([
    [0.1, 0.2, 0.3],
    [0.4, 0.5, 0.6],
    [0.7, 0.8, 0.9],
    [1.0, 1.1, 1.2],
])

def lookup(E, ids):
    return E[ids]

print(lookup(E, [2, 0, 2]).shape)
