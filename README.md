# RocketSim

Engineering analysis for liquid rocket engines, with a live 3D model of the engine.

Choose a propellant and set chamber pressure, mixture ratio, expansion ratio, throat size and throttle. RocketSim solves the nozzle thermodynamics, shows the engine as a true-scale 3D model that changes with every parameter, and carries the same engine through a staged ascent, launch-window timing, spare-parts planning and a neural-network surrogate check.

![RocketSim demo](docs/demo.gif)

[Watch the full-quality video](docs/demo.mp4) (34 seconds, 1440 x 810)

## Contents

- [What it does](#what-it-does)
- [What is new in 1.1](#what-is-new-in-11)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Using the application](#using-the-application)
- [Project layout](#project-layout)
- [Documentation](#documentation)
- [Technology](#technology)
- [Limits](#limits)

## What it does

| Tab | What you get |
|---|---|
| **Engine** | Thrust, specific impulse, flow rate, chamber temperature, exit Mach number and exit pressure. A nozzle-condition gauge (overexpanded, matched, underexpanded). Thrust and Isp from sea level to vacuum. A check against the neural-network surrogate. The 3D engine model. |
| **Ascent** | A two-stage planar ascent integrated with fourth-order Runge-Kutta: orbit reached or not, perigee and apogee, maximum dynamic pressure, stage events, altitude, speed, acceleration and flight path. Adjustable pitch program. |
| **Launch windows** | When a launch site crosses the plane of a target orbit, split into ascending and descending passes, with launch azimuths and the speed gained from Earth's rotation. |
| **Spare parts** | Weibull reliability curves for six engine parts, the operating hours at which each reaches a replacement threshold, and a recommended spares count for a fleet. |
| **Surrogate model** | Accuracy of a neural-network ensemble trained to reproduce the engine physics, a live comparison across chamber pressure, and the uncertainty band the ensemble reports. |

### The 3D engine

The model is rebuilt from the design parameters on every change, in metres, so proportions are real.

- **Thrust chamber** with a Rao-style parabolic bell. The contraction ratio falls as chamber pressure rises. Bell length and exit diameter follow the expansion ratio and throat diameter.
- **Section view** cuts the chamber, nozzle and injector head along the axis, with hatched wall sections, injector elements and the inner liner.
- **Liner heat map** follows an axial heat-flux profile that peaks at the throat, scaled by chamber temperature and throttle.
- **Regeneratively cooled nozzle** with a coolant tube bundle, hoop bands and manifolds.
- **Turbopump** with oxidiser and fuel volutes, a visible spinning rotor behind a guard cage, a gas generator and a turbine exhaust duct with its own small plume.
- **Feed lines**: frost-covered oxidiser line, fuel supply to the exit manifold, fuel transfer to the injector head.
- **Gimbal mount** with two actuators that extend and retract as the engine tilts.
- **Plume** shaped by the ratio of exit pressure to ambient pressure. It contracts when overexpanded, bulges when underexpanded and spreads wide in vacuum. Shock-cell spacing follows the exit Mach number. Colour follows the propellant and mixture ratio.
- **Callouts** with live values, anchored to the components.

Drag to orbit and scroll to zoom. The toolbar toggles Section view, Callouts, Gimbal sweep and Auto-rotate, and resets the camera. The camera re-frames automatically when the engine changes size.

## What is new in 1.1

Version 1.1 is a rebuild of the front end and a set of corrections to the physics. The complete list, with before and after numbers, is in [CHANGELOG.md](CHANGELOG.md).

**New**
- A detailed 3D engine that responds to every parameter, with a section view, live callouts and a gimbal.
- A redesigned interface with a dark 3D viewport, readout bar, numeric entry beside every slider, and SVG charts with hover read-outs.
- Thrust and Isp against altitude, a nozzle-condition gauge and a live surrogate comparison.
- Pitch-program and Stage 2 controls in the Ascent tab.
- A responsive layout that works on a phone.
- Everything the browser needs is bundled, so the application runs offline.

**Corrected**
- The 3D view never loaded in the previous version (it imported a module path that no longer exists).
- The example vehicle could not reach orbit: its Stage 2 engine had a thrust-to-weight of 0.17, and the default pitch program was too aggressive.
- Dynamic pressure and drag ignored Earth's rotation, giving a false maximum of 102 kPa on the launch pad.
- The circularisation burn had a sign error and reported about 15,700 m/s.
- Launch windows repeated every half sidereal day instead of once per day for each pass.

## Screenshots

**Section view** shows the heat-glowing liner, injector elements and hatched wall sections.

![Engine section view](docs/images/engine-section-view.png)

**Exterior** shows the regeneratively cooled nozzle, turbopump, feed lines and gimbal frame.

![Engine exterior](docs/images/engine-exterior.png)

**Vacuum with a large bell** shows the underexpanded plume spreading wide.

![Engine in vacuum with a large bell](docs/images/engine-vacuum-large-bell.png)

**Ascent**

![Ascent analysis](docs/images/ascent.png)

**Launch windows**

![Launch windows](docs/images/launch-windows.png)

**Spare parts**

![Spare parts](docs/images/spare-parts.png)

**Surrogate model**

![Surrogate model](docs/images/surrogate-model.png)

The layout adapts to narrow screens:

<img src="docs/images/phone-layout.png" alt="RocketSim on a phone" width="300">

## Quick start

Requirements: Python 3.10 or newer, and a browser with WebGL 2 for the 3D view. The analysis tabs work without WebGL.

```bash
git clone <your-repository-url>
cd rocketsim/backend

python -m venv .venv
.venv\Scripts\activate            # Windows
# source .venv/bin/activate       # Linux or macOS

pip install -r requirements.txt
uvicorn server:app --port 8000
```

Open http://localhost:8000.

On first start the backend trains the surrogate model (a few seconds) and caches it in `backend/surrogate_lox_rp1.joblib`. To train it ahead of time, run `python ml_model.py`.

## Using the application

1. **Engine tab.** Move any slider. The 3D model changes at once and the numbers follow within a fraction of a second. Pick a preset under Operating condition (sea level, 5 km, 10 km, 30 km, vacuum) to see how the plume and the nozzle gauge respond.
2. **Section view.** Toggle it to see inside the chamber and the injector head. Toggle Gimbal sweep to watch the actuators work.
3. **Ascent tab.** The engine panel on the left becomes the Stage 1 engine. Change the vehicle masses, the Stage 2 throat and the pitch program, and the result recalculates. The pitch program matters: a vehicle with low liftoff thrust-to-weight needs a slow pitch-over.
4. **Launch windows tab.** Set the site latitude and longitude and the target inclination, node and altitude.
5. **Spare parts tab.** Set a reliability threshold, the operating hours per engine and the fleet size.
6. **Surrogate model tab.** Shows how closely the learned model follows the physics across chamber pressure, using the design from the Engine panel.

## Project layout

```
rocketsim/
  backend/
    physics.py          nozzle thermodynamics, staging, RK4 ascent, orbital elements, launch windows
    ml_model.py         MLP-ensemble surrogate of the engine physics (scikit-learn)
    reliability.py      Weibull reliability for spare parts
    server.py           FastAPI application, JSON API, serves the frontend
    requirements.txt
  frontend/
    index.html          page shell
    style.css
    app.js              controls, API calls, results
    engine3d.js         the 3D engine model, plume, callouts
    charts.js           SVG charts
    vendor/             three.js and its addons (bundled)
    fonts/              Barlow (bundled)
  docs/
    ARCHITECTURE.md     how the pieces fit, and how the 3D model follows the physics
    API.md              endpoint reference with real examples
    demo.mp4, demo.gif  the demo video
    images/             screenshots
  tools/
    record_demo.py      regenerates the demo video
  CHANGELOG.md
```

## Documentation

- [CHANGELOG.md](CHANGELOG.md) lists what changed in 1.1, including the corrections and their before and after values.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the data flow, the geometry and plume models, and how the interface stays responsive.
- [docs/API.md](docs/API.md) documents every endpoint with request and response examples.
- [tools/record_demo.py](tools/record_demo.py) regenerates the demo video from the running application.

## Technology

- **Backend:** Python, FastAPI, NumPy, scikit-learn (neural-network ensemble), joblib
- **Frontend:** JavaScript ES modules, three.js (WebGL 2), SVG charts, no build step
- **Fonts:** Barlow and Barlow Semi Condensed

## Limits

Read these before relying on any number.

- The physics is ideal-gas and isentropic, with empirical flame-temperature and efficiency factors. It has not been validated against test-stand data.
- The 3D model is a representative engine scaled from the design parameters. It is not a CAD model of any real engine. Only the thrust chamber is sized directly from the design; the turbopump, feed lines and frame are proportional estimates, and the rotor speed shown is illustrative.
- The ascent is planar, with no yaw, wind or closed-loop guidance. The pitch program is a simple exponential.
- Launch-window timing is a two-body geometry estimate, not a precision ephemeris.
- The Weibull parameters for spare parts are typical orders of magnitude, not vendor data. Replace them with test or field data before any procurement decision.
- The surrogate model covers LOX / RP-1 inside its training range only.
- The example vehicle is illustrative and does not represent a specific real launcher.
