# API reference

The backend serves a JSON API under `/api`. FastAPI also generates interactive documentation at http://localhost:8000/docs while the server is running. All requests and responses use JSON. Out-of-range inputs return HTTP 422 with the offending field.

Units: pressures in bar unless a field name says `kpa`, temperatures in kelvin, thrust in kilonewtons, masses in kilograms, times in seconds unless the name ends in `_h` or `_min`.

## Engine design object

Used by several endpoints.

| Field | Type | Range | Default | Meaning |
|---|---|---|---|---|
| `propellant` | string | `lox_rp1`, `lox_lh2`, `lox_ch4` | `lox_rp1` | Propellant combination |
| `pc_bar` | number | 20 to 400 | 150 | Chamber pressure |
| `of` | number | 1 to 8 | 2.6 | Oxidiser to fuel mixture ratio |
| `eps` | number | 2 to 200 | 16 | Nozzle expansion (area) ratio |
| `throat_d_m` | number | 0.05 to 1.5 | 0.20 | Throat diameter in metres |
| `throttle` | number | 0.4 to 1.0 | 1.0 | Fraction of full thrust |
| `p_amb_kpa` | number | 0 to 110 | 101.325 | Ambient pressure |

## GET /api/propellants

Lists the available propellants.

```json
{ "key": "lox_rp1", "label": "LOX / RP-1", "gamma": 1.24, "molar_mass": 0.0215,
  "tc_peak": 3670.0, "of_opt": 2.6, "of_width": 0.6 }
```

`of_opt` is the mixture ratio of peak flame temperature and `of_width` is how quickly it falls away. The interface uses them to range the mixture-ratio slider and to colour the plume.

## POST /api/engine

Performance of one engine at one ambient pressure, plus a surrogate comparison for LOX / RP-1.

Request: an engine design object.

```json
{ "propellant": "lox_rp1", "pc_bar": 150, "of": 2.6, "eps": 16,
  "throat_d_m": 0.2, "throttle": 1.0, "p_amb_kpa": 101.325 }
```

Response:

```json
{
  "physics": {
    "propellant": "LOX / RP-1",
    "pc_bar": 150.0,
    "chamber_temp_K": 3670.0,
    "c_star_ms": 1761.07,
    "mdot_kgs": 267.59,
    "exhaust_velocity_ms": 2991.28,
    "exit_mach": 3.757,
    "exit_pressure_bar": 0.896,
    "throat_area_m2": 0.031,
    "exit_area_m2": 0.503,
    "thrust_vac_kN": 845.45,
    "thrust_sl_kN": 794.52,
    "thrust_amb_kN": 794.52,
    "isp_vac_s": 322.18,
    "isp_sl_s": 302.77,
    "nozzle_state": "overexpanded (flow separation risk at low altitude)"
  },
  "surrogate": {
    "in_domain": true,
    "thrust_vac_kN": { "surrogate": 870.87, "uncertainty": 11.95 },
    "isp_vac_s":     { "surrogate": 322.4,  "uncertainty": 0.10 },
    "metrics": { "...": "same content as /api/ml/metrics, per target" }
  }
}
```

`surrogate` is `null` for propellants other than LOX / RP-1. `in_domain` is `false` when the design lies outside the surrogate's training range. `uncertainty` is the standard deviation across the ensemble members.

## POST /api/engine-sweep

Thrust and Isp from sea level to vacuum for one engine, using an exponential atmosphere with a 7.2 km scale height.

Request: an engine design object (`p_amb_kpa` is ignored).

Response: 16 altitude points.

```json
{ "points": [
  { "alt_km": 0, "p_amb_kpa": 101.325, "thrust_kN": 794.52, "isp_s": 302.77 },
  { "alt_km": 1, "p_amb_kpa": 88.19,   "thrust_kN": 801.12, "isp_s": 305.29 }
] }
```

## GET /api/default-vehicle

Returns a ready-made request body for `/api/ascent`: a two-stage vehicle, a 22,800 kg payload and the default pitch program. It is illustrative and does not represent a real launcher.

## POST /api/ascent

Simulates a staged, planar ascent to main engine cutoff.

| Field | Type | Range | Default | Meaning |
|---|---|---|---|---|
| `stages` | array | at least one | | Stage objects, first stage first |
| `payload_kg` | number | 0 or more | | Payload mass |
| `lat_deg` | number | -90 to 90 | 28.5 | Launch latitude |
| `kick_s` | number | 0 to 60 | 14 | Vertical rise before the pitch-over begins |
| `tau_s` | number | 5 to 600 | 120 | Pitch-over time constant |
| `theta_inf_deg` | number | 0 to 60 | 0 | Flight-path angle the pitch program approaches |
| `cd` | number | | 0.30 | Drag coefficient |
| `ref_area_m2` | number | | 10.7 | Drag reference area |
| `dt` | number | 0.05 to 2 | 0.5 | Integration step in seconds |

Stage object:

| Field | Type | Meaning |
|---|---|---|
| `name` | string | Label |
| `dry_kg` | number, above 0 | Stage dry mass |
| `prop_kg` | number, above 0 | Propellant mass |
| `engines` | integer, 1 to 40 | Engines on the stage |
| `engine` | engine design object | Engine used by every engine on the stage |
| `engine_mass_kg` | number | Mass of one engine (default 470) |

Response, trimmed. For the default vehicle:

```json
{
  "status": "orbit",
  "liftoff_mass_kg": 540500.0,
  "twr_liftoff": 1.35,
  "ideal_dv_ms": 9228.4,
  "ideal_dv_by_stage_ms": [ "..." ],
  "meco": { "t_s": 478.6, "alt_km": 267.6, "speed_ms": 7921.9 },
  "orbit": { "perigee_km": 234.8, "apogee_km": 946.0, "eccentricity": 0.051,
             "semi_major_km": 6968.5, "period_min": 96.5, "inclination_deg_planar": 0.0 },
  "orbit_achieved": true,
  "circularisation_dv_ms": 190.7,
  "max_q": { "q_kPa": 27.6, "t_s": 68.0, "alt_km": 11.2 },
  "stage_events": [ { "stage": 1, "t_s": 164.0, "alt_km": 84.2, "speed_ms": 3272.8 }, "..." ],
  "stage_burn_times_s": [ 164.0, 314.6 ],
  "series": [ { "t": 1.0, "alt_km": 0.0017, "speed_ms": 408.8, "downrange_km": 0.41,
                "q_kPa": 0.007, "mass_kg": 538091.7, "thrust_kN": 7150.8,
                "pitch_deg": 90.0, "stage": 1 }, "..." ]
}
```

`status` is `orbit`, `suborbital` or `crashed`. `orbit` is `null` when the final state is not bound. `circularisation_dv_ms` is the burn at apogee that raises perigee to the apogee radius, and is `null` unless an orbit was reached. `speed_ms` is inertial speed; `q_kPa` uses speed relative to the rotating atmosphere.

## POST /api/launch-windows

Times at which a launch site passes through the plane of a target circular orbit.

| Field | Type | Range | Default | Meaning |
|---|---|---|---|---|
| `lat_deg` | number | -90 to 90 | 28.5 | Site latitude |
| `lon_deg` | number | | -80.6 | Site longitude |
| `inc_deg` | number | 0 to 180 | 51.6 | Orbit inclination |
| `raan_deg` | number | | 0 | Right ascension of the ascending node |
| `gmst0_deg` | number | | 0 | Sidereal time at the start of the search |
| `alt_km` | number | 150 to 36000 | 400 | Circular orbit altitude |
| `hours` | number | above 0, up to 720 | 24 | Length of the search period |

Response:

```json
{
  "reachable": true,
  "windows": [
    { "pass": "ascending", "time_s": 25391.9, "time_h": 7.053,
      "inertial_azimuth_deg": 44.98, "earth_azimuth_deg": 42.73,
      "earth_rotation_boost_ms": 408.7, "required_inertial_speed_ms": 7668.6 }
  ]
}
```

`reachable` is `false` when the inclination is below the site latitude, in which case a `message` explains why and `windows` is empty. Each pass (`ascending` or `descending`) appears once per sidereal day.

## POST /api/parts

Weibull reliability and spares for six engine parts.

| Field | Type | Range | Default | Meaning |
|---|---|---|---|---|
| `threshold` | number | 0.5 to 0.999 | 0.90 | Reliability at which a part is replaced |
| `duty_h` | number | 0 or more | 40 | Operating hours per engine |
| `engines` | integer | 1 to 100 | 9 | Engines in the fleet |

Response:

```json
{
  "threshold": 0.9, "duty_h": 40.0, "engines": 9,
  "parts": [
    { "key": "turbopump_bearing", "name": "Turbopump bearing",
      "eta_h": 4000.0, "beta": 2.1,
      "replace_at_h": 1369.8, "reliability_at_duty": 0.99994,
      "expected_failures_fleet": 0.00057, "spares_recommended": 1, "status": "ok" }
  ]
}
```

`eta_h` is the Weibull scale and `beta` the shape. `status` is `ok`, `within margin` (within 0.03 of the threshold) or `replace now`. The parameters are typical orders of magnitude, not vendor data.

## GET /api/ml/metrics

Accuracy of the surrogate on held-out designs, and how it was trained.

```json
{
  "metrics": {
    "thrust_vac_kN": { "r2": 0.99987, "mape_pct": 1.948, "p95_error_pct": 7.939, "mean_uncertainty": 19.72 },
    "isp_vac_s":     { "r2": 0.99950, "mape_pct": 0.048, "p95_error_pct": 0.144, "mean_uncertainty": 0.13 }
  },
  "n_train": 4000, "n_test": 800, "ensemble_size": 5,
  "train_seconds": 3.8, "trained_at": "2026-12-13T00:00:00+00:00",
  "propellant": "LOX / RP-1",
  "bounds": { "pc_bar": [50, 300], "of": [1.8, 3.6], "eps": [5, 80], "throat_d_m": [0.1, 0.5] },
  "features": ["pc_bar", "of", "eps", "throat_d_m"],
  "targets": ["thrust_vac_kN", "isp_vac_s"]
}
```

Values vary slightly between training runs.

## Errors

| Status | Cause |
|---|---|
| 400 | Unknown propellant key |
| 422 | A field is missing or outside its allowed range |
| 503 | The surrogate has not finished loading |
