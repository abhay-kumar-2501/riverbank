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
    # The base engine's own move; older rollout sets did not record it (use the policy's move).
    base = np.concatenate([p[6] if p[6] is not None else p[4] for p in parts])
    return x, y, net, np.concatenate(states), default, parts[0][5], base


def load_one(prefix):
    meta = json.load(open(prefix + ".meta.json"))
    nf = meta["numFeatures"]
    x = np.fromfile(prefix + ".x.f32", dtype=np.float32).reshape(-1, nf)
    y = np.fromfile(prefix + ".y.f32", dtype=np.float32)
    net = np.fromfile(prefix + ".net.f32", dtype=np.float32)
    state = np.fromfile(prefix + ".state.i32", dtype=np.int32)
    default = np.fromfile(prefix + ".def.u8", dtype=np.uint8).astype(bool)
    base_path = prefix + ".base.u8"
    base = None
    if __import__("os").path.exists(base_path):
        base = np.fromfile(base_path, dtype=np.uint8).astype(bool)
        if len(base) != len(default):
            base = None
    return x, y, net, state, default, meta, base


def export_ensemble(boosters, meta, path, extra):
    """One model file whose prediction is the average of the boosters (leaf values ÷ K)."""
    import tempfile, os
    k = len(boosters)
    trees = []
    for b in boosters:
        tmp = tempfile.NamedTemporaryFile(suffix=".json", delete=False).name
        export(b, meta, tmp, {})
        part = json.load(open(tmp))
        os.unlink(tmp)
        n_used = b.best_iteration or b.num_trees()
        for t in part["trees"][:n_used]:
            t["v"] = [round(v / k, 6) for v in t["v"]]
            trees.append(t)
    out = {"kind": "gbdt-regression", "numClass": 1, "features": meta["features"], "trees": trees, "meta": extra}
    with open(path, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))


def policy_gain(pred, net, state, default, margin, base=None):
    """Mean gain (bb/decision) over the rollout policy's move of the deployed rule: the model's pick
    replaces the BASE engine's move when it beats it by `margin` (base defaults to the policy's move)."""
    if base is None:
        base = default
    order = np.argsort(state, kind="stable")
    s, p, n, d, e = state[order], pred[order], net[order], default[order], base[order]
    bounds = np.flatnonzero(np.diff(s)) + 1
    gains, switches, oracle = [], 0, []
    for grp_p, grp_n, grp_d, grp_e in zip(np.split(p, bounds), np.split(n, bounds), np.split(d, bounds), np.split(e, bounds)):
        if not grp_d.any():
            continue
        di = int(np.argmax(grp_d))
        ei = int(np.argmax(grp_e)) if grp_e.any() else di
        bi = int(np.argmax(grp_p))
        pick = bi if grp_p[bi] - grp_p[ei] > margin else ei
        switches += pick != di
        gains.append(grp_n[pick] - grp_n[di])
        oracle.append(grp_n.max() - grp_n[di])
    g = np.array(gains)
    return g.mean(), g.std() / np.sqrt(len(g)), switches / len(g), float(np.mean(oracle)), len(g)


def main():
    prefix, out_path = sys.argv[1:3]
    rounds = int(sys.argv[3]) if len(sys.argv) > 3 else 800
    t0 = time.time()
    x, y, net, state, default, meta, base = load(prefix)
    print(f"rows where the policy's move differs from the base engine's: {np.mean(default != base):.1%}", flush=True)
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
    # Ensemble: several boosters on different random subsamples, averaged.
    boosters = []
    n_models = int(__import__("os").environ.get("ENSEMBLE", "5"))
    for k in range(n_models):
        p = dict(params, seed=17 + k, bagging_seed=101 + k, feature_fraction_seed=211 + k)
        dtrain = lgb.Dataset(x[train], yc[train])
        dvalid = lgb.Dataset(x[valid], yc[valid], reference=dtrain)
        b = lgb.train(
            p,
            dtrain,
            num_boost_round=rounds,
            valid_sets=[dvalid],
            callbacks=[lgb.early_stopping(50, verbose=False), lgb.log_evaluation(200)],
        )
        boosters.append(b)
        print(f"model {k + 1}/{n_models}: {b.best_iteration} rounds ({time.time() - t0:.0f}s)", flush=True)

    def predict(rows):
        return np.mean([b.predict(rows, num_iteration=b.best_iteration) for b in boosters], axis=0)

    # Choose the override margin on the VALIDATION split; report the test split only for that choice.
    margins = (0.0, 0.25, 0.5, 1.0, 1.5, 2.0, 3.0)
    pv = predict(x[valid])
    val = {m: policy_gain(pv, net[valid], state[valid], default[valid], m, base[valid]) for m in margins}
    for m in margins:
        g, se, rate, _, n = val[m]
        print(f"validation gain (margin {m}): {g:+.3f} ± {se:.3f} bb/decision · switches {rate:.1%} · n={n}")
    best_margin = max(margins, key=lambda m: val[m][0] - val[m][1])
    pt = predict(x[test])
    g, se, rate, oracle, n = policy_gain(pt, net[test], state[test], default[test], best_margin, base[test])
    g0, se0, rate0, _, _ = policy_gain(pt, net[test], state[test], default[test], 0.0, base[test])
    test_by_margin = {m: policy_gain(pt, net[test], state[test], default[test], m, base[test]) for m in margins}
    print(f"chosen margin {best_margin} (on validation)")
    print(f"TEST policy gain at chosen margin: {g:+.3f} ± {se:.3f} bb/decision · switches {rate:.1%} · oracle {oracle:+.2f} · n={n}")
    print(f"(test gain at margin 0 for reference: {g0:+.3f} ± {se0:.3f}, switches {rate0:.1%})")
    results = {
        "chosenMargin": best_margin,
        "test": {"gain": float(g), "se": float(se), "switchRate": float(rate), "n": int(n)},
        "testByMargin": {str(m): {"gain": float(v[0]), "se": float(v[1]), "switchRate": float(v[2])} for m, v in test_by_margin.items()},
    }
    booster = boosters[0]

    imp = booster.feature_importance("gain")
    order = np.argsort(-imp)
    print("feature importance: " + ", ".join(f"{meta['features'][i]} {imp[i] / imp.sum():.1%}" for i in order[:12]))
    export_ensemble(boosters, meta, out_path, {"rows": int(len(y)), "heldOut": results, "margin": best_margin, "models": len(boosters)})
    print(f"exported → {out_path}")


if __name__ == "__main__":
    main()
