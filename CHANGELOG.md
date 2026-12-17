# Changelog

## 1.1.0

A rebuild of the front end and a set of corrections to the physics. Items under Corrected change results, so numbers from 1.0 will differ.

### Added

- **Detailed 3D engine model** built from the design parameters at true scale: Rao-style bell, convergent section and chamber, injector head and face, regeneratively cooled nozzle with tube bundle, hoop bands and manifolds, turbopump with a visible spinning rotor, gas generator and exhaust duct, oxidiser and fuel feed lines, gimbal mount and two actuators.
- **Section view** that cuts the thrust chamber along its axis, with hatched wall sections and injector elements.
- **Liner heat map** driven by an axial heat-flux profile, chamber temperature and throttle.
- **Pressure-dependent plume**: shape follows the ratio of exit pressure to ambient pressure, shock-cell spacing follows the exit Mach number, colour follows the propellant and mixture ratio.
- **Live callouts** attached to components, showing current values.
- **Gimbal sweep**, auto-rotate and camera reset. The camera re-frames when the engine changes size, unless the user has taken control of it.
- **Adaptive render resolution** that lowers itself on slow graphics hardware.
- **Engine tab**: thrust and Isp from sea level to vacuum, a nozzle-condition gauge, ambient-pressure presets (sea level, 5 km, 10 km, 30 km, vacuum) and a live surrogate comparison.
- **Ascent tab**: pitch-program controls (vertical rise, pitch-over time constant, final flight-path angle), a Stage 2 throat control, thrust acceleration, and a flight-path chart.
- **Launch-window timeline** and a configurable search period.
- **Spare-parts chart** of reliability against operating hours for every part.
- **Surrogate tab**: a live comparison of the surrogate and the physics model across chamber pressure, with the ensemble uncertainty band.
- **Per-propellant mixture-ratio range**: the O/F slider re-ranges and resets to the propellant's optimum when the propellant changes.
- **Numeric entry** beside every slider.
- **Responsive layout** for tablets and phones.
- **Bundled assets**: three.js, its addons and the fonts ship with the project, so the application works offline.
- `POST /api/engine-sweep` endpoint. `GET /api/propellants` now also returns `of_width`.
- `tools/record_demo.py`, which regenerates the demo video.

### Corrected

| Problem | Before | After |
|---|---|---|
| **3D view did not load.** It imported `OrbitControls` from a CDN path that was removed from three.js after r147. | No 3D view | three.js bundled as ES modules |
| **Dynamic pressure and drag used inertial velocity**, so a rocket on the pad felt a 408 m/s wind from Earth's rotation. | Maximum dynamic pressure 102 kPa at T+0 s | 27.6 kPa at T+68 s (example vehicle) |
| **Circularisation burn had a sign error.** Horizontal speed was measured against the wrong tangent direction. It is now the burn at apogee that raises perigee to the apogee radius. | About 15,700 m/s | 191 m/s |
| **Example Stage 2 engine was far too small.** | 0.12 m throat, 199 kN, thrust-to-weight 0.17 at ignition | 0.26 m throat, 97 bar, 1,007 kN, thrust-to-weight 0.86 |
| **Default pitch program crashed the example vehicle.** A 40 s pitch-over is too aggressive at a liftoff thrust-to-weight of 1.35. | Vertical rise 12 s, time constant 40 s, final angle 12 degrees: crashed at T+286 s | 14 s, 120 s, 0 degrees: reaches a 235 by 946 km orbit |
| **Launch windows repeated every half sidereal day.** A given pass recurs once per sidereal day. | Each pass listed about every 12 hours | One entry per pass per sidereal day (for example 7.05 h and 30.99 h) |

### Changed

- Server start-up uses a lifespan handler instead of the deprecated `on_event` hook.
- The server registers the correct MIME type for `.js`, `.mjs` and `.woff2`. On Windows the registry can map `.js` to `text/plain`, which makes browsers refuse ES modules.
- Pitch-program inputs are validated on the server: vertical rise 0 to 60 s, time constant 5 to 600 s, final angle 0 to 60 degrees.
- The ascent uses the engine panel as the Stage 1 engine, so engine changes now carry through to the ascent result.
- Labels use plain words in sentence case, for example shape and scale for the Weibull parameters, and spread for the ensemble standard deviation.

### Known limits

See the Limits section of the [README](README.md#limits).

## 1.0.0

Initial version: nozzle thermodynamics, staged ascent, launch windows, Weibull spare parts, neural-network surrogate, and a basic three.js engine view.
