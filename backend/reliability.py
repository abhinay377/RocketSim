"""
rocketsim.reliability
=====================
Weibull reliability for engine spare parts.

    R(t) = exp(-(t / eta)^beta)        F(t) = 1 - R(t)
    beta > 1 : wear-out (failure rate rises with time)
    beta < 1 : infant mortality
    beta = 1 : random failures

Expected failures over a horizon T for an as-good-as-new renewal process is
approximated by the cumulative hazard H(T) = (T / eta)^beta. Spare count uses
the expected value plus two standard deviations (Poisson approximation).

Parameters are typical engineering orders of magnitude, not vendor data.
Replace them with your own test or field data before using for procurement.
"""
from __future__ import annotations

import math
from typing import List

PARTS = [
    {"key": "turbopump_bearing", "name": "Turbopump bearing", "eta_h": 4000.0, "beta": 2.1},
    {"key": "igniter", "name": "Igniter", "eta_h": 600.0, "beta": 1.4},
    {"key": "injector_face", "name": "Injector face", "eta_h": 9000.0, "beta": 1.8},
    {"key": "ablative_liner", "name": "Ablative liner", "eta_h": 2500.0, "beta": 2.6},
    {"key": "main_valve_seal", "name": "Main valve seal", "eta_h": 1500.0, "beta": 1.2},
    {"key": "gimbal_actuator", "name": "Gimbal actuator", "eta_h": 7000.0, "beta": 1.6},
]


def reliability(t_h: float, eta: float, beta: float) -> float:
    return math.exp(-((t_h / eta) ** beta))


def time_to_threshold(eta: float, beta: float, threshold: float) -> float:
    """Operating hours at which R(t) first drops to the threshold."""
    return eta * (-math.log(threshold)) ** (1.0 / beta)


def evaluate(threshold: float, duty_h: float, engines: int) -> List[dict]:
    rows = []
    for p in PARTS:
        t_rep = time_to_threshold(p["eta_h"], p["beta"], threshold)
        r_duty = reliability(duty_h, p["eta_h"], p["beta"])
        h_T = (duty_h / p["eta_h"]) ** p["beta"]
        expected = engines * h_T
        spares = math.ceil(expected + 2.0 * math.sqrt(max(expected, 0.0)))
        rows.append({
            "key": p["key"],
            "name": p["name"],
            "eta_h": p["eta_h"],
            "beta": p["beta"],
            "replace_at_h": t_rep,
            "reliability_at_duty": r_duty,
            "expected_failures_fleet": expected,
            "spares_recommended": spares,
            "status": "replace now" if r_duty < threshold else ("within margin" if r_duty < threshold + 0.03 else "ok"),
        })
    return rows
