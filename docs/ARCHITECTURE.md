# Architecture

This document explains how RocketSim is put together and how the 3D model follows the physics.

## Overview

```mermaid
flowchart LR
    subgraph Browser
      UI[app.js<br/>controls and results]
      V3D[engine3d.js<br/>3D engine view]
      CH[charts.js<br/>SVG charts]
    end
    subgraph Backend
      API[server.py<br/>FastAPI]
      PH[physics.py<br/>nozzle, ascent, windows]
      ML[ml_model.py<br/>surrogate ensemble]
      RL[reliability.py<br/>Weibull]
    end
    UI -- sliders --> V3D
    UI -- JSON --> API
    API --> PH
    API --> ML
    API --> RL
    API -- results --> UI
    UI -- exit pressure, Mach, temperature --> V3D
    UI --> CH
```

The backend does all of the engineering calculation. The browser draws the results and a 3D model. Nothing in the browser recomputes the physics.

## Two update paths for the 3D model

Dragging a slider triggers two things at the same time:

1. **Immediate.** `app.js` calls `EngineView.setDesign()` with the slider values. The 3D model rebuilds its geometry straight away from those values (chamber pressure, expansion ratio, throat diameter, propellant, throttle, ambient pressure). The interface feels instant because it does not wait for the network.
2. **Refined.** After a short pause the request goes to `/api/engine`. When the solver replies, `EngineView.setPerf()` receives the exit pressure, exit Mach number and chamber temperature. These drive the plume shape and the liner glow, and they update the readout bar and callouts.

If a slow reply arrives after a newer request was sent, it is discarded using a sequence number.

## Backend

| Module | Responsibility |
|---|---|
| `physics.py` | Isentropic nozzle relations with an empirical flame-temperature curve; mass flow, thrust, Isp, exit conditions; stage and vehicle definitions; planar ascent integrated with RK4; orbital elements; launch-window geometry |
| `ml_model.py` | Five-member MLP ensemble trained on 4,000 sampled LOX / RP-1 designs. Inputs: chamber pressure, O/F, expansion ratio, throat diameter. Outputs: vacuum thrust and vacuum Isp, with the ensemble spread as an uncertainty estimate |
| `reliability.py` | Weibull reliability, time to a reliability threshold, expected fleet failures and a spares count (expected value plus two standard deviations) |
| `server.py` | Request validation (Pydantic), the JSON API, and static serving of the frontend |

Ascent drag and dynamic pressure use the velocity relative to the co-rotating atmosphere, not the inertial velocity.

## Frontend

| File | Responsibility |
|---|---|
| `app.js` | Builds the controls from a schema, routes slider events, calls the API, renders each tab, drives the 3D view |
| `engine3d.js` | The `EngineView` class: scene, engine geometry, plume and floor shaders, callouts, camera framing |
| `charts.js` | Small SVG line charts with two axes, log scale, markers, uncertainty bands and a hover read-out |
| `vendor/` | three.js r160 and the addons used (orbit controls, post-processing, environment) |

There is no build step. The page loads ES modules directly through an import map.

## How the 3D model follows the parameters

All lengths are in metres. The thrust chamber is sized from the design; everything else is scaled from the throat radius `rt` through a factor `k = clamp(rt / 0.1, 0.6, 2.6)`.

### Chamber and nozzle geometry

| Quantity | Rule |
|---|---|
| Throat radius | `rt = throat diameter / 2` |
| Contraction ratio | `6.0 - 3.0 * clamp((pc - 50) / 250, 0, 1)`, so higher pressure gives a smaller chamber |
| Chamber radius | `rt * sqrt(contraction ratio)` |
| Chamber length | 1.6 times the chamber radius |
| Convergent section | 30 degree half-angle, joined to the throat by an arc of radius `1.5 rt` |
| Throat divergence | arc of radius `0.382 rt` out to an initial bell angle of 28 degrees |
| Bell | parabola (quadratic Bezier) from 28 degrees to an exit angle of 8 degrees |
| Exit radius | `rt * sqrt(expansion ratio)` |
| Bell length | 80 percent of the length of a 15 degree cone: `0.8 * (Re - rt) / tan(15 degrees)` |
| Wall thickness | `0.2 rt` with a minimum of 14 mm, 25 percent thicker at the throat |

### Liner heat map

The inner wall colour is looked up from a heat value along the contour: `0.10 + 0.90 * exp(-(x / w)^2)`, where `x` is the distance from the throat in throat radii, and `w` is 1.9 upstream of the throat and 3.0 downstream. Emissive intensity scales with `(Tc / 3700)^3` and with throttle.

### Plume

The plume is a surface of revolution whose radius is computed in the vertex shader. With `x = ln(pe / pamb)` clamped to `[-1.3, 4.2]` and `t` the distance from the exit in exit radii:

```
growth    g = 0.34 x   when x < 0   (overexpanded: contracts)
          g = 0.42 x   when x >= 0  (underexpanded: bulges)
radius    R(t) / Re = (1 + g * (1 - exp(-t / 1.5)) + 0.05 t) * (1 + A * sin(2 pi t / P) * exp(-0.12 t))
cell size P = 0.9 * sqrt(Me^2 - 1)           (exit radii, from the exit Mach number)
amplitude A = 0.025 + 0.11 * |tanh(x)|
```

Brightness is multiplied by `0.45 + 0.55 * (pamb / 101.3)^0.25`, so the plume fades at altitude. Colour comes from the propellant and is shifted by the mixture ratio relative to the propellant's optimum: oxidiser-rich runs whiter, fuel-rich runs deeper and sootier. Throttle scales length, brightness and flicker.

### Other behaviour that follows the design

| Visual | Driven by |
|---|---|
| Turbopump rotor speed | throttle (`6 + 30 * throttle` rad/s; illustrative, not a real rpm) |
| Motion-blur disc around the rotor | throttle above about 55 percent |
| Engine vibration | throttle |
| Light at the nozzle exit | throttle, propellant |
| Floor glow under the plume | throttle |
| Callout text | solver output |
| Mixture-ratio slider range | propellant optimum and width |

## Rendering notes

- Section view uses half surfaces of revolution plus hatched cap polygons computed from the wall profile, not a clipping plane, so the cut faces are solid.
- Reflections use a generated environment map; shadows use one directional light.
- Bloom is applied through a post-processing chain with multisampled render targets.
- **Adaptive resolution.** The render scale is reduced by 20 percent steps (to a minimum of 0.6) whenever the smoothed frame time exceeds 34 ms. It never raises itself.
- Rendering pauses when the 3D view is hidden, for example on the other tabs.
- With `prefers-reduced-motion` set, gimbal sweep, vibration and light flicker are disabled and the rotor slows.

## Verification

The application was tested end to end in headless Chromium with software WebGL, covering every tab, slider and toggle, three propellants, vacuum and sea-level operation, and desktop and phone widths, with no console errors. Software rendering is much slower than a GPU, so frame rate was not benchmarked.

The backend corrections were checked by running the physics directly: the example vehicle reaches orbit, peak dynamic pressure occurs after liftoff rather than on the pad, the circularisation burn is a plausible 191 m/s, and each launch-window pass appears once per sidereal day.

## Regenerating the demo video

`tools/record_demo.py` drives the real application in a headless browser and advances the 3D clock by exactly 1/15 s per frame, so the video is smooth even on a machine without a GPU. See the header of that file for the steps.
