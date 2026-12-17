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
