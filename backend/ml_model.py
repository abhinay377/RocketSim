"""
rocketsim.ml_model
==================
Neural-network surrogate of the engine physics.

The physics engine is cheap, but the surrogate is what the UI uses for fast
what-if sweeps and to show how well a learned model reproduces the physics.
An ensemble of MLPs gives a predictive spread (uncertainty) for each output.

Inputs : chamber pressure (bar), O/F ratio, expansion ratio, throat diameter
Outputs: vacuum thrust (kN), vacuum Isp (s)
Scope  : LOX / RP-1 only (the training distribution).

Run `python ml_model.py` once to train and cache the model; the server also
trains automatically on first start if no cache exists.
"""
from __future__ import annotations

import os
import time
from datetime import datetime, timezone

import joblib
import numpy as np
from sklearn.compose import TransformedTargetRegressor
from sklearn.metrics import r2_score
from sklearn.neural_network import MLPRegressor
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from physics import EngineDesign

BOUNDS = {
    "pc_bar": (50.0, 300.0),
    "of": (1.8, 3.6),
    "eps": (5.0, 80.0),
    "throat_d_m": (0.10, 0.50),
}
FEATURES = ["pc_bar", "of", "eps", "throat_d_m"]
TARGETS = ["thrust_vac_kN", "isp_vac_s"]
MODEL_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "surrogate_lox_rp1.joblib")


def sample_designs(rng: np.random.Generator, n: int) -> np.ndarray:
    cols = [rng.uniform(lo, hi, n) for lo, hi in (BOUNDS[f] for f in FEATURES)]
    return np.column_stack(cols)


def physics_targets(X: np.ndarray) -> np.ndarray:
    out = np.empty((len(X), len(TARGETS)))
    for i, (pc, of, eps, d) in enumerate(X):
        r = EngineDesign("lox_rp1", pc, of, eps, d).evaluate()
        out[i] = [r["thrust_vac_kN"], r["isp_vac_s"]]
    return out


def make_net(seed: int) -> TransformedTargetRegressor:
    return TransformedTargetRegressor(
        regressor=make_pipeline(
            StandardScaler(),
            MLPRegressor(hidden_layer_sizes=(48, 48), activation="tanh", solver="adam",
                         learning_rate_init=3e-3, max_iter=1500, early_stopping=True,
                         n_iter_no_change=30, random_state=seed),
        ),
        transformer=StandardScaler(),
    )


def train(n_train: int = 4000, n_test: int = 800, seeds=(0, 1, 2, 3, 4)) -> dict:
    rng = np.random.default_rng(42)
    X = sample_designs(rng, n_train + n_test)
    Y = physics_targets(X)
    Xtr, Xte = X[:n_train], X[n_train:]
    Ytr, Yte = Y[:n_train], Y[n_train:]

    t0 = time.time()
    models = [make_net(s).fit(Xtr, Ytr) for s in seeds]
    preds = np.stack([m.predict(Xte) for m in models])     # (members, n, targets)
    mean = preds.mean(axis=0)
    spread = preds.std(axis=0)

    metrics = {}
    for j, name in enumerate(TARGETS):
        err = np.abs(mean[:, j] - Yte[:, j]) / np.abs(Yte[:, j])
        metrics[name] = {
            "r2": float(r2_score(Yte[:, j], mean[:, j])),
            "mape_pct": float(100.0 * err.mean()),
            "p95_error_pct": float(100.0 * np.percentile(err, 95)),
            "mean_uncertainty": float(spread[:, j].mean()),
        }

    bundle = {
        "models": models,
        "features": FEATURES,
        "targets": TARGETS,
        "bounds": BOUNDS,
        "metrics": metrics,
        "n_train": n_train,
        "n_test": n_test,
        "ensemble_size": len(seeds),
        "train_seconds": time.time() - t0,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "propellant": "LOX / RP-1",
    }
    joblib.dump(bundle, MODEL_PATH)
    return bundle


class Surrogate:
    def __init__(self, path: str = MODEL_PATH):
        if not os.path.exists(path):
            bundle = train()
        else:
            bundle = joblib.load(path)
        self.bundle = bundle
        self.models = bundle["models"]
        self.metrics = bundle["metrics"]

    def in_domain(self, pc_bar: float, of: float, eps: float, d: float) -> bool:
        vals = {"pc_bar": pc_bar, "of": of, "eps": eps, "throat_d_m": d}
        return all(BOUNDS[k][0] <= v <= BOUNDS[k][1] for k, v in vals.items())

    def predict(self, pc_bar: float, of: float, eps: float, d: float) -> dict:
        X = np.array([[pc_bar, of, eps, d]])
        P = np.stack([m.predict(X)[0] for m in self.models])
        mean, std = P.mean(axis=0), P.std(axis=0)
        return {
            name: {"surrogate": float(mean[j]), "uncertainty": float(std[j])}
            for j, name in enumerate(TARGETS)
        }


if __name__ == "__main__":
    b = train()
    for k, v in b["metrics"].items():
        print(f"{k}: R2={v['r2']:.5f}  MAPE={v['mape_pct']:.3f}%  P95={v['p95_error_pct']:.3f}%")
    print(f"trained in {b['train_seconds']:.1f} s -> {MODEL_PATH}")
