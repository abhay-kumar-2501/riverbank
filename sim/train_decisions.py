"""
Train the decision model from counterfactual rollouts.

usage: python sim/train_decisions.py <rollout-prefix> <out.json> [rounds]

Each decision point has every candidate move replayed on identical cards,
so for held-out points we can score any policy exactly: the gain of the
model's pick over the current policy's move, in big blinds per decision.
"""
import json
import sys
import time

import lightgbm as lgb
import numpy as np

sys.path.insert(0, __import__("os").path.dirname(__file__))
from train_actions import export  # noqa: E402


def load(prefixes):
    """One or more rollout sets (comma-separated prefixes); state ids are made unique per set."""
    parts = [load_one(p) for p in prefixes.split(",")]
    offset = 0
    states = []
    for part in parts:
        st = part[3].astype(np.int64) + offset
        offset = int(st.max()) + 1
        states.append(st)
    x = np.concatenate([p[0] for p in parts])
    y = np.concatenate([p[1] for p in parts])
    net = np.concatenate([p[2] for p in parts])
    default = np.concatenate([p[4] for p in parts])
    return x, y, net, np.concatenate(states), default, parts[0][5]


def load_one(prefix):
    meta = json.load(open(prefix + ".meta.json"))
    nf = meta["numFeatures"]
    x = np.fromfile(prefix + ".x.f32", dtype=np.float32).reshape(-1, nf)
    y = np.fromfile(prefix + ".y.f32", dtype=np.float32)
    net = np.fromfile(prefix + ".net.f32", dtype=np.float32)
    state = np.fromfile(prefix + ".state.i32", dtype=np.int32)
    default = np.fromfile(prefix + ".def.u8", dtype=np.uint8).astype(bool)
    return x, y, net, state, default, meta


def policy_gain(pred, net, state, default, margin):
    """Mean gain (bb/decision) of switching to the model's pick when it beats the current move by `margin`."""
    order = np.argsort(state, kind="stable")
    s, p, n, d = state[order], pred[order], net[order], default[order]
    bounds = np.flatnonzero(np.diff(s)) + 1
    gains, switches, oracle = [], 0, []
    for grp_p, grp_n, grp_d in zip(np.split(p, bounds), np.split(n, bounds), np.split(d, bounds)):
        if not grp_d.any():
            continue
        di = int(np.argmax(grp_d))
        bi = int(np.argmax(grp_p))
        pick = bi if grp_p[bi] - grp_p[di] > margin else di
        switches += pick != di
        gains.append(grp_n[pick] - grp_n[di])
        oracle.append(grp_n.max() - grp_n[di])
    g = np.array(gains)
    return g.mean(), g.std() / np.sqrt(len(g)), switches / len(g), float(np.mean(oracle)), len(g)


def main():
    prefix, out_path = sys.argv[1:3]
    rounds = int(sys.argv[3]) if len(sys.argv) > 3 else 800
    t0 = time.time()
    x, y, net, state, default, meta = load(prefix)
    print(f"rows {len(y):,}, decision points {len(np.unique(state)):,}, features {x.shape[1]}", flush=True)

    # Split by decision point so all moves of a point stay together.
    test = (np.abs(state * 2654435761) % 10) == 0
    valid = (np.abs(state * 2654435761) % 10) == 1
    train = ~(test | valid)
    yc = np.clip(y, -60, 60)
    params = {
        "objective": "huber",
        "alpha": 15.0,
        "learning_rate": 0.04,
        "num_leaves": 63,
        "min_data_in_leaf": 300,
        "feature_fraction": 0.9,
        "bagging_fraction": 0.8,
        "bagging_freq": 1,
        "lambda_l2": 5.0,
        "max_bin": 127,
        "num_threads": 10,
        "verbose": -1,
    }
    dtrain = lgb.Dataset(x[train], yc[train])
    dvalid = lgb.Dataset(x[valid], yc[valid], reference=dtrain)
    booster = lgb.train(
        params,
        dtrain,
        num_boost_round=rounds,
        valid_sets=[dvalid],
        callbacks=[lgb.early_stopping(50, verbose=False), lgb.log_evaluation(100)],
    )
    print(f"trained {booster.best_iteration or booster.num_trees()} rounds in {time.time() - t0:.0f}s", flush=True)

    pred = booster.predict(x[test], num_iteration=booster.best_iteration)
    results = {}
    for margin in (0.0, 0.25, 0.5, 1.0):
        mean, se, rate, oracle, n = policy_gain(pred, net[test], state[test], default[test], margin)
        results[str(margin)] = {"gain": float(mean), "se": float(se), "switchRate": float(rate)}
        print(f"held-out policy gain (margin {margin}): {mean:+.3f} ± {se:.3f} bb/decision · switches {rate:.1%} · oracle {oracle:+.2f} · n={n}")

    imp = booster.feature_importance("gain")
    order = np.argsort(-imp)
    print("feature importance: " + ", ".join(f"{meta['features'][i]} {imp[i] / imp.sum():.1%}" for i in order[:12]))
    export(booster, meta, out_path, {"rows": int(len(y)), "heldOut": results, "rounds": booster.best_iteration})
    print(f"exported → {out_path}")


if __name__ == "__main__":
    main()
