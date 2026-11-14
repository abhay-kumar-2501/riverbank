"""
Train the opponent-action model: P(action | hand state, situation, style).

usage: python sim/train_actions.py <train-prefix> <test-prefix> <out.json> [max_rows]

Reads the binary rows written by `sim.mjs actions`, trains a LightGBM
multiclass model, reports log loss on a held-out population against two
baselines, and exports compact trees for the TypeScript runtime
(src/lib/poker/gbdt.ts).
"""
import json
import sys
import time

import lightgbm as lgb
import numpy as np


def load(prefixes, max_rows=None):
    """One or more data sets (comma-separated prefixes), concatenated in order."""
    parts = [load_one(p, None) for p in prefixes.split(",")]
    x = np.concatenate([p[0] for p in parts])
    y = np.concatenate([p[1] for p in parts])
    if max_rows and len(y) > max_rows:
        x, y = x[:max_rows], y[:max_rows]
    return x, y, parts[0][2]


def load_one(prefix, max_rows=None):
    meta = json.load(open(prefix + ".meta.json"))
    x = np.fromfile(prefix + ".x.f32", dtype=np.float32).reshape(-1, meta["numFeatures"])
    y = np.fromfile(prefix + ".y.u8", dtype=np.uint8).astype(np.int32)
    if max_rows and len(y) > max_rows:
        # Keep whole sessions: take the first max_rows rows (sessions are contiguous).
        x, y = x[:max_rows], y[:max_rows]
    return x, y, meta


def logloss(p, y):
    return float(-np.mean(np.log(np.clip(p[np.arange(len(y)), y], 1e-9, 1))))


def export(booster, meta, path, extra):
    dump = booster.dump_model(num_iteration=booster.best_iteration or -1)
    num_class = dump["num_class"]
    trees = []
    for info in dump["tree_info"]:
        f, t, left, right, v = [], [], [], [], []

        def walk(node):
            i = len(f)
            f.append(-1)
            t.append(0.0)
            left.append(-1)
            right.append(-1)
            v.append(0.0)
            if "leaf_value" in node:
                v[i] = node["leaf_value"]
                return i
            assert node["decision_type"] == "<=", node["decision_type"]
            f[i] = node["split_feature"]
            t[i] = node["threshold"]
            left[i] = walk(node["left_child"])
            right[i] = walk(node["right_child"])
            return i

        walk(info["tree_structure"])
        trees.append({"f": f, "t": [round(x, 6) for x in t], "l": left, "r": right, "v": [round(x, 6) for x in v]})
    out = {
        "kind": "gbdt-multiclass",
        "numClass": num_class,
        "features": meta["features"],
        "outcomes": meta.get("outcomes"),
        "trees": trees,
        "meta": extra,
    }
    with open(path, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))


def main():
    train_prefix, test_prefix, out_path = sys.argv[1:4]
    max_rows = int(sys.argv[4]) if len(sys.argv) > 4 else 6_000_000
    t0 = time.time()
    x, y, meta = load(train_prefix, max_rows)
    xt, yt, _ = load(test_prefix, 1_500_000)
    num_class = len(meta["outcomes"])
    print(f"train rows {len(y):,}, test rows {len(yt):,}, features {x.shape[1]}, classes {num_class}", flush=True)

    # Validation = the last 5% of rows. Rows are written session by session,
    # so this holds out whole sessions (no rows from the same session on both sides).
    valid = np.zeros(len(y), dtype=bool)
    valid[int(len(y) * 0.95):] = True
    params = {
        "objective": "multiclass",
        "num_class": num_class,
        "learning_rate": 0.08,
        "num_leaves": int(__import__("os").environ.get("NUM_LEAVES", "31")),
        "min_data_in_leaf": 400,
        "feature_fraction": 0.9,
        "bagging_fraction": 0.7,
        "bagging_freq": 1,
        "lambda_l2": 1.0,
        "max_bin": 63,
        "num_threads": 10,
        "verbose": -1,
    }
    dtrain = lgb.Dataset(x[~valid], y[~valid], free_raw_data=True)
    dvalid = lgb.Dataset(x[valid], y[valid], reference=dtrain)
    booster = lgb.train(
        params,
        dtrain,
        num_boost_round=int(sys.argv[5]) if len(sys.argv) > 5 else 220,
        valid_sets=[dvalid],
        callbacks=[lgb.early_stopping(20, verbose=False), lgb.log_evaluation(40)],
    )
    print(f"trained {booster.num_trees() // num_class} rounds in {time.time() - t0:.0f}s", flush=True)

    # Held-out population: compare with simple baselines.
    p = booster.predict(xt, num_iteration=booster.best_iteration)
    model_ll = logloss(p, yt)
    # Baseline 1: outcome frequencies given only facing / not facing (no hand info).
    facing = xt[:, 3] > 0.5
    base = np.zeros_like(p)
    for flag in (False, True):
        m = (x[:, 3] > 0.5) == flag
        freq = np.bincount(y[m], minlength=num_class) + 1.0
        base[facing == flag] = freq / freq.sum()
    base_ll = logloss(base, yt)
    # Baseline 2: hand state + facing only (like a coarse table).
    key_train = (np.floor(x[:, 0] * 20) * 8 + x[:, 1] * 2 + (x[:, 3] > 0.5)).astype(int)
    key_test = (np.floor(xt[:, 0] * 20) * 8 + xt[:, 1] * 2 + (xt[:, 3] > 0.5)).astype(int)
    table = np.ones((key_train.max() + 2, num_class))
    np.add.at(table, (key_train, y), 1)
    table /= table.sum(1, keepdims=True)
    table_ll = logloss(table[np.minimum(key_test, len(table) - 1)], yt)
    acc = float(np.mean(p.argmax(1) == yt))
    print(f"held-out log loss: model {model_ll:.4f} · hand-table {table_ll:.4f} · no-hand baseline {base_ll:.4f} · accuracy {acc:.3f}")

    imp = booster.feature_importance("gain")
    order = np.argsort(-imp)
    print("feature importance (gain): " + ", ".join(f"{meta['features'][i]} {imp[i] / imp.sum():.1%}" for i in order[:12]))

    export(
        booster,
        meta,
        out_path,
        {
            "trainRows": int(len(y)),
            "testRows": int(len(yt)),
            "heldOutLogLoss": model_ll,
            "tableLogLoss": table_ll,
            "baselineLogLoss": base_ll,
            "accuracy": acc,
            "rounds": booster.best_iteration or booster.num_trees() // num_class,
        },
    )
    print(f"exported → {out_path}")


if __name__ == "__main__":
    main()
