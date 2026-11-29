#!/usr/bin/env python3
"""Builds the offline dictionary the note Actions tab reads (static/dictionary/) from Princeton WordNet 3.0.

Run once by hand (it is not part of the build):
    pip install nltk
    python3 -c "import nltk; nltk.download('wordnet')"
    python3 scripts/build-dictionary.py

What it writes (plain JSON, ASCII only, every meaning stored ONCE):
  meta.json        {"v": 1, "shard": 1024, "meanings": N, "source": "WordNet 3.0"}
  m-<n>.json       the meanings numbered n*1024 .. n*1024+1023: [pos, [lemmas], definition, [[lemma, antonym], ...]?]
                   (pos is n v a r). Meanings are numbered in alphabetical order of their first lemma, so most of one word's
                   meanings sit in the same file or the next one.
  idx-<c>.json     the words that start with letter <c> (idx-_.json: digits and symbols): word -> [meaning numbers], most common
                   meaning first (WordNet's own order)
  exc.json         irregular forms -> base word ("ran" -> "run", "geese" -> "goose")
  LICENSE-WordNet.txt   WordNet's licence, which has to travel with the data
The reader is src/lib/utils/dictionary.ts: keep the two in step.
"""
import collections, json, os, re, sys

import nltk
from nltk.corpus import wordnet as wn

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "static", "dictionary")
SHARD = 1024
POS = {"n": "n", "v": "v", "a": "a", "s": "a", "r": "r"}
POS_RANK = {"n": 0, "v": 1, "a": 2, "r": 3}


def clean(name):
    return name.replace("_", " ")


def dump(path, obj):
    with open(path, "w", encoding="ascii") as f:
        json.dump(obj, f, separators=(",", ":"), ensure_ascii=True)


def main():
    os.makedirs(OUT, exist_ok=True)
    for f in os.listdir(OUT):
        if f.endswith(".json") or f.endswith(".txt"):
            os.remove(os.path.join(OUT, f))
    synsets = list(wn.all_synsets())
    synsets.sort(key=lambda s: (clean(s.lemmas()[0].name()).lower(), POS_RANK[POS[s.pos()]], s.offset()))
    number = {s: i for i, s in enumerate(synsets)}
    rows = []
    for s in synsets:
        row = [POS[s.pos()], [clean(l.name()) for l in s.lemmas()], s.definition()]
        ants = [[clean(l.name()), clean(a.name())] for l in s.lemmas() for a in l.antonyms()]
        if ants:
            row.append(ants)
        rows.append(row)
    for n in range(0, (len(rows) + SHARD - 1) // SHARD):
        dump(os.path.join(OUT, f"m-{n}.json"), rows[n * SHARD:(n + 1) * SHARD])
    words = sorted({clean(l.name()).lower() for s in synsets for l in s.lemmas()})
    shards = collections.defaultdict(dict)
    for w in words:
        ids = [number[s] for s in wn.synsets(w.replace(" ", "_"))]
        if not ids:
            continue
        k = w[0] if re.match(r"[a-z]", w[0]) else "_"
        shards[k][w] = ids
    for k, v in shards.items():
        dump(os.path.join(OUT, f"idx-{k}.json"), v)
    exc = {}
    wnroot = wn.root.path  # the folder of WordNet's own files
    for name in ("noun.exc", "verb.exc", "adj.exc", "adv.exc"):
        with open(os.path.join(wnroot, name), encoding="ascii", errors="ignore") as f:
            for line in f.read().splitlines():
                parts = line.split()
                if len(parts) >= 2:
                    exc.setdefault(clean(parts[0]).lower(), clean(parts[1]).lower())
    dump(os.path.join(OUT, "exc.json"), exc)
    dump(os.path.join(OUT, "meta.json"), {"v": 1, "shard": SHARD, "meanings": len(rows), "source": "WordNet 3.0"})
    with open(os.path.join(wnroot, "LICENSE"), encoding="ascii", errors="ignore") as f:
        lic = f.read()
    with open(os.path.join(OUT, "LICENSE-WordNet.txt"), "w", encoding="ascii") as f:
        f.write(lic)
    print(f"{len(rows)} meanings in {(len(rows) + SHARD - 1) // SHARD} files, {len(words)} words in {len(shards)} files, {len(exc)} irregular forms")


if __name__ == "__main__":
    sys.exit(main())
