"""
rocketsim.server
================
FastAPI application: JSON API for the physics, ML surrogate, orbital timing and
reliability models, and it serves the frontend from ../frontend.

Run:
    pip install -r requirements.txt
    uvicorn server:app --reload --port 8000
then open http://localhost:8000
"""
from __future__ import annotations

import math
import mimetypes
import os
from contextlib import asynccontextmanager
from typing import List

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import physics as ph
import reliability as rel
from ml_model import Surrogate

# Windows can map .js to text/plain through the registry, which makes browsers refuse ES modules.
mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("font/woff2", ".woff2")

FRONTEND = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "frontend")

surrogate: Surrogate | None = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global surrogate
    surrogate = Surrogate()
    yield


app = FastAPI(title="RocketSim", version="1.1.0", lifespan=lifespan)


# ---------------------------------------------------------------- schemas
class EngineIn(BaseModel):
    propellant: str = "lox_rp1"
    pc_bar: float = Field(150.0, ge=20, le=400)
    of: float = Field(2.6, ge=1.0, le=8.0)
    eps: float = Field(16.0, ge=2.0, le=200.0)
    throat_d_m: float = Field(0.20, ge=0.05, le=1.5)
    throttle: float = Field(1.0, ge=0.4, le=1.0)
    p_amb_kpa: float = Field(101.325, ge=0.0, le=110.0)


class StageIn(BaseModel):
    name: str
    dry_kg: float = Field(..., gt=0)
    prop_kg: float = Field(..., gt=0)
    engines: int = Field(..., ge=1, le=40)
    engine: EngineIn = EngineIn()
    engine_mass_kg: float = 470.0


class AscentIn(BaseModel):
    stages: List[StageIn]
    payload_kg: float = Field(..., ge=0)
    lat_deg: float = Field(28.5, ge=-90, le=90)
    kick_s: float = Field(14.0, ge=0, le=60)
    tau_s: float = Field(120.0, gt=5, le=600)
    theta_inf_deg: float = Field(0.0, ge=0, le=60)
    cd: float = 0.30
    ref_area_m2: float = 10.7
    dt: float = Field(0.5, gt=0.05, le=2.0)


class WindowIn(BaseModel):
    lat_deg: float = Field(28.5, ge=-90, le=90)
    lon_deg: float = -80.6
    inc_deg: float = Field(51.6, ge=0, le=180)
    raan_deg: float = 0.0
    gmst0_deg: float = 0.0
    alt_km: float = Field(400.0, ge=150, le=36000)
    hours: float = Field(24.0, gt=0, le=720)


class PartsIn(BaseModel):
    threshold: float = Field(0.90, ge=0.5, le=0.999)
    duty_h: float = Field(40.0, ge=0)
    engines: int = Field(9, ge=1, le=100)


# ---------------------------------------------------------------- helpers
def _engine(e: EngineIn) -> ph.EngineDesign:
    if e.propellant not in ph.PROPELLANTS:
        raise HTTPException(400, f"Unknown propellant '{e.propellant}'")
    return ph.EngineDesign(e.propellant, e.pc_bar, e.of, e.eps, e.throat_d_m, e.throttle)


def _strip(d: dict) -> dict:
    return {k: v for k, v in d.items() if not k.startswith("_")}


# ---------------------------------------------------------------- API
@app.get("/api/propellants")
def propellants():
    return [{"key": p.key, "label": p.label, "gamma": p.gamma, "molar_mass": p.molar_mass,
             "tc_peak": p.tc_peak, "of_opt": p.of_opt, "of_width": p.of_width} for p in ph.PROPELLANTS.values()]


@app.get("/api/default-vehicle")
def default_vehicle():
    """A two-stage LEO vehicle, loosely in the class of a Falcon-9-style launcher (illustrative)."""
    return {
        "payload_kg": 22800,
        "stages": [
            {"name": "Stage 1", "dry_kg": 22000, "prop_kg": 395000, "engines": 9,
             "engine": {"propellant": "lox_rp1", "pc_bar": 150, "of": 2.6, "eps": 16,
                        "throat_d_m": 0.20, "throttle": 1.0, "p_amb_kpa": 101.325},
             "engine_mass_kg": 470},
            {"name": "Stage 2", "dry_kg": 4000, "prop_kg": 92000, "engines": 1,
             "engine": {"propellant": "lox_rp1", "pc_bar": 97, "of": 2.6, "eps": 165,
                        "throat_d_m": 0.26, "throttle": 1.0, "p_amb_kpa": 0.0},
             "engine_mass_kg": 470},
        ],
        "lat_deg": 28.5, "kick_s": 14.0, "tau_s": 120.0, "theta_inf_deg": 0.0,
        "cd": 0.30, "ref_area_m2": 10.7, "dt": 0.5,
    }


@app.post("/api/engine")
def engine_perf(e: EngineIn):
    d = _engine(e)
    perf = d.evaluate(p_amb=e.p_amb_kpa * 1000.0)
    result = {"physics": _strip(perf), "surrogate": None}
    if e.propellant == "lox_rp1" and surrogate is not None:
        in_dom = surrogate.in_domain(e.pc_bar, e.of, e.eps, e.throat_d_m)
        pred = surrogate.predict(e.pc_bar, e.of, e.eps, e.throat_d_m)
        result["surrogate"] = {
            "in_domain": in_dom,
            "thrust_vac_kN": pred["thrust_vac_kN"],
            "isp_vac_s": pred["isp_vac_s"],
            "metrics": surrogate.metrics,
        }
    return result


@app.post("/api/engine-sweep")
def engine_sweep(e: EngineIn):
    """Thrust and Isp from sea level to vacuum (isothermal atmosphere, same model as the ascent)."""
    d = _engine(e)
    rows = []
    for alt_km in [0, 1, 2, 3, 5, 7, 10, 13, 16, 20, 25, 30, 40, 50, 70, 100]:
        p_amb = ph.P_SEA * math.exp(-alt_km * 1000.0 / ph.SCALE_HEIGHT)
        r = d.evaluate(p_amb=p_amb)
        rows.append({"alt_km": alt_km, "p_amb_kpa": p_amb / 1000.0,
                     "thrust_kN": r["thrust_amb_kN"],
                     "isp_s": r["thrust_amb_kN"] * 1000.0 / (r["mdot_kgs"] * ph.G0)})
    return {"points": rows}


@app.post("/api/ascent")
def ascent(a: AscentIn):
    stages = [ph.Stage(s.name, s.dry_kg, s.prop_kg, s.engines, _engine(s.engine), s.engine_mass_kg)
              for s in a.stages]
    cfg = ph.AscentConfig(lat_deg=a.lat_deg, kick_s=a.kick_s, tau_s=a.tau_s,
                          theta_inf_deg=a.theta_inf_deg, cd=a.cd, ref_area_m2=a.ref_area_m2, dt=a.dt)
    return ph.simulate_ascent(stages, a.payload_kg, cfg)


@app.post("/api/launch-windows")
def windows(w: WindowIn):
    return ph.launch_windows(w.lat_deg, w.lon_deg, w.inc_deg, w.raan_deg, w.gmst0_deg, w.alt_km, w.hours)


@app.post("/api/parts")
def parts(p: PartsIn):
    return {"threshold": p.threshold, "duty_h": p.duty_h, "engines": p.engines,
            "parts": rel.evaluate(p.threshold, p.duty_h, p.engines)}


@app.get("/api/ml/metrics")
def ml_metrics():
    if surrogate is None:
        raise HTTPException(503, "Surrogate not loaded")
    b = surrogate.bundle
    return {"metrics": b["metrics"], "n_train": b["n_train"], "n_test": b["n_test"],
            "ensemble_size": b["ensemble_size"], "train_seconds": b["train_seconds"],
            "trained_at": b["trained_at"], "propellant": b["propellant"], "bounds": b["bounds"],
            "features": b["features"], "targets": b["targets"]}


# ---------------------------------------------------------------- frontend
@app.get("/")
def index():
    return FileResponse(os.path.join(FRONTEND, "index.html"))


app.mount("/", StaticFiles(directory=FRONTEND), name="frontend")
