"""
rocketsim.physics
=================
Physics core: ideal-gas nozzle thermodynamics (isentropic, choked flow),
multi-stage vehicle mass model, planar ascent integrated with RK4 (gravity,
drag with exponential atmosphere, pitch program), two-body orbital elements,
and launch-window geometry for an inclined orbit.

Units are SI unless a name says otherwise (bar, kN, km are used for display).

Known simplifications (stated so the model is read correctly):
  * Flame temperature uses a smooth empirical curve around the optimum O/F.
  * Ascent is planar (2-D in the orbital plane); no yaw/roll, no wind.
  * Earth rotation only gives the initial eastward velocity boost.
  * Coast phase is not integrated; orbit is evaluated at burnout (MECO).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional

# ---------------------------------------------------------------- constants
G0 = 9.80665                  # m/s^2, standard gravity
R_UNIV = 8.314462618          # J/(mol K)
MU_EARTH = 3.986004418e14     # m^3/s^2
R_EARTH = 6.378137e6          # m, equatorial radius
OMEGA_EARTH = 7.2921159e-5    # rad/s, sidereal rotation
SIDEREAL_DAY_S = 86164.0905
P_SEA = 101325.0              # Pa
RHO_SEA = 1.225               # kg/m^3
SCALE_HEIGHT = 7200.0         # m, isothermal atmosphere approximation


# ---------------------------------------------------------------- propellants
@dataclass(frozen=True)
class Propellant:
    key: str
    label: str
    gamma: float          # ratio of specific heats of combustion products
    molar_mass: float     # kg/mol of exhaust
    tc_peak: float        # K, chamber temperature at optimum mixture ratio
    of_opt: float         # optimum O/F mass ratio
    of_width: float       # sensitivity of Tc to O/F
    eta_c: float = 0.97   # characteristic-velocity (combustion) efficiency
    eta_noz: float = 0.985  # nozzle efficiency (divergence + friction)


PROPELLANTS: Dict[str, Propellant] = {
    "lox_rp1": Propellant("lox_rp1", "LOX / RP-1", 1.24, 0.0215, 3670.0, 2.6, 0.6),
    "lox_lh2": Propellant("lox_lh2", "LOX / LH2", 1.22, 0.0132, 3530.0, 5.8, 1.2),
    "lox_ch4": Propellant("lox_ch4", "LOX / CH4", 1.24, 0.0205, 3550.0, 3.3, 0.8),
}


def flame_temperature(p: Propellant, of: float) -> float:
    """Chamber temperature vs mixture ratio (empirical Gaussian-shaped penalty)."""
    x = (of - p.of_opt) / p.of_width
    return p.tc_peak * (1.0 - 0.12 * (1.0 - math.exp(-0.5 * x * x)))


# ---------------------------------------------------------------- isentropic relations
def gamma_flow(g: float) -> float:
    """Gamma function for choked flow: c* = sqrt(R*Tc/M) / Gamma."""
    return math.sqrt(g) * (2.0 / (g + 1.0)) ** ((g + 1.0) / (2.0 * (g - 1.0)))


def area_ratio(mach: float, g: float) -> float:
    """A/A* as a function of Mach (isentropic)."""
    k = (g + 1.0) / (2.0 * (g - 1.0))
    return (1.0 / mach) * ((2.0 / (g + 1.0)) * (1.0 + 0.5 * (g - 1.0) * mach * mach)) ** k


def mach_from_area_ratio(eps: float, g: float) -> float:
    """Supersonic exit Mach for expansion ratio eps (bisection on the supersonic branch)."""
    lo, hi = 1.0 + 1e-9, 40.0
    for _ in range(120):
        mid = 0.5 * (lo + hi)
        if area_ratio(mid, g) < eps:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi)


# ---------------------------------------------------------------- engine
@dataclass
class EngineDesign:
    propellant: str = "lox_rp1"
    pc_bar: float = 150.0        # chamber pressure at full throttle
    of: float = 2.6              # mixture ratio (mass O/F)
    eps: float = 16.0            # nozzle area ratio Ae/At
    throat_d_m: float = 0.20     # throat diameter
    throttle: float = 1.0        # 0.4 .. 1.0

    def evaluate(self, p_amb: float = P_SEA) -> dict:
        """Steady-state performance of one engine at the given ambient pressure."""
        p = PROPELLANTS[self.propellant]
        g = p.gamma
        tc = flame_temperature(p, self.of)
        pc = self.pc_bar * 1e5 * self.throttle
        at = math.pi * (self.throat_d_m / 2.0) ** 2
        ae = at * self.eps

        cstar = math.sqrt(R_UNIV * tc / p.molar_mass) / gamma_flow(g) * p.eta_c
        mdot = pc * at / cstar

        mach = mach_from_area_ratio(self.eps, g)
        t_ratio = 1.0 + 0.5 * (g - 1.0) * mach * mach
        pe = pc * t_ratio ** (-g / (g - 1.0))
        te = tc / t_ratio
        ve = mach * math.sqrt(g * R_UNIV * te / p.molar_mass) * p.eta_noz

        f_vac = mdot * ve + pe * ae
        f_sl = mdot * ve + (pe - P_SEA) * ae
        f_amb = mdot * ve + (pe - p_amb) * ae
        isp_vac = f_vac / (mdot * G0)
        isp_sl = f_sl / (mdot * G0)

        if pe < p_amb * 0.98:
            nozzle_state = "overexpanded (flow separation risk at low altitude)"
        elif pe > p_amb * 1.02:
            nozzle_state = "underexpanded (plume expands; efficient in vacuum)"
        else:
            nozzle_state = "near-optimal expansion"

        return {
            "propellant": p.label,
            "chamber_temp_K": tc,
            "c_star_ms": cstar,
            "mdot_kgs": mdot,
            "exit_mach": mach,
            "exit_pressure_bar": pe / 1e5,
            "exhaust_velocity_ms": ve,
            "exit_area_m2": ae,
            "throat_area_m2": at,
            "thrust_vac_kN": f_vac / 1000.0,
            "thrust_sl_kN": f_sl / 1000.0,
            "thrust_amb_kN": f_amb / 1000.0,
            "isp_vac_s": isp_vac,
            "isp_sl_s": isp_sl,
            "nozzle_state": nozzle_state,
            "pc_bar": self.pc_bar * self.throttle,
            "_ve": ve,
            "_pe": pe,
            "_ae": ae,
        }


# ---------------------------------------------------------------- vehicle
@dataclass
class Stage:
    name: str
    dry_kg: float                 # structure, tanks, avionics
    prop_kg: float                # usable propellant
    engines: int
    engine: EngineDesign
    engine_mass_kg: float = 470.0

    def perf(self) -> dict:
        r = self.engine.evaluate()
        return {
            "count": self.engines,
            "mdot": r["mdot_kgs"] * self.engines,          # total stage mass flow
            "ve": r["_ve"],
            "pe": r["_pe"],
            "ae_each": r["_ae"],
            "isp_vac": r["isp_vac_s"],
            "thrust_sl_kN": r["thrust_sl_kN"] * self.engines,
            "thrust_vac_kN": r["thrust_vac_kN"] * self.engines,
            "dry_total": self.dry_kg + self.engines * self.engine_mass_kg,
            "prop": self.prop_kg,
            "burn_time": self.prop_kg / (r["mdot_kgs"] * self.engines),
        }


@dataclass
class AscentConfig:
    lat_deg: float = 28.5
    kick_s: float = 14.0          # vertical rise before pitch program
    tau_s: float = 120.0          # pitch-over time constant (slow enough for a ~1.35 liftoff T/W)
    theta_inf_deg: float = 0.0    # asymptotic flight-path angle
    cd: float = 0.30
    ref_area_m2: float = 10.7     # ~3.7 m diameter fairing
    dt: float = 0.5
    max_time_s: float = 1500.0
    record_every: int = 2


def pitch_angle(t: float, cfg: AscentConfig) -> float:
    """Thrust angle above local horizontal (rad). 90 deg = straight up."""
    if t < cfg.kick_s:
        return math.radians(90.0)
    inf = math.radians(cfg.theta_inf_deg)
    return inf + (math.radians(90.0) - inf) * math.exp(-(t - cfg.kick_s) / cfg.tau_s)


def orbital_elements(x: float, y: float, vx: float, vy: float) -> Optional[dict]:
    """Two-body elements from an Earth-centred state. None if not bound."""
    r = math.hypot(x, y)
    v2 = vx * vx + vy * vy
    energy = 0.5 * v2 - MU_EARTH / r
    if energy >= 0:
        return None
    h = x * vy - y * vx
    a = -MU_EARTH / (2.0 * energy)
    e = math.sqrt(max(0.0, 1.0 + 2.0 * energy * h * h / (MU_EARTH ** 2)))
    rp = a * (1.0 - e) - R_EARTH
    ra = a * (1.0 + e) - R_EARTH
    period = 2.0 * math.pi * math.sqrt(a ** 3 / MU_EARTH)
    return {
        "perigee_km": rp / 1000.0,
        "apogee_km": ra / 1000.0,
        "eccentricity": e,
        "semi_major_km": a / 1000.0,
        "period_min": period / 60.0,
        "inclination_deg_planar": 0.0,
    }


def simulate_ascent(stages: List[Stage], payload_kg: float, cfg: AscentConfig) -> dict:
    if not stages:
        raise ValueError("At least one stage is required.")

    perfs = [s.perf() for s in stages]
    n = len(stages)

    # Ignition mass of each stage (payload + this and all upper stages, incl. dry)
    ignition = []
    for k in range(n):
        upper = sum(perfs[j]["dry_total"] + perfs[j]["prop"] for j in range(k, n))
        ignition.append(payload_kg + upper)
    liftoff_mass = ignition[0]

    # Ideal (vacuum, no-loss) delta-v by the rocket equation, per stage
    ideal_dv_stage = []
    for k in range(n):
        ideal_dv_stage.append(perfs[k]["isp_vac"] * G0 * math.log(ignition[k] / (ignition[k] - perfs[k]["prop"])))
    ideal_dv = sum(ideal_dv_stage)

    twr_liftoff = perfs[0]["thrust_sl_kN"] * 1000.0 / (liftoff_mass * G0)

    # State: Earth-centred inertial, planar. Launch site at (0, R_EARTH).
    lat = math.radians(cfg.lat_deg)
    w_atm = OMEGA_EARTH * math.cos(lat)          # rotation rate of the atmosphere about the planar launch axis
    v_rot = w_atm * R_EARTH
    x, y = 0.0, R_EARTH
    vx, vy = v_rot, 0.0
    m = liftoff_mass
    t = 0.0
    k = 0
    prop_left = perfs[0]["prop"]
    series = []
    max_q = {"q_kPa": 0.0, "t_s": 0.0, "alt_km": 0.0}
    stage_events = []
    step = 0
    status = "running"

    def accel(xx, yy, vvx, vvy, tt, mass, pf):
        r = math.hypot(xx, yy)
        alt = r - R_EARTH
        rx, ry = xx / r, yy / r
        tx, ty = ry, -rx
        pa = P_SEA * math.exp(-max(alt, 0.0) / SCALE_HEIGHT)
        th = pitch_angle(tt, cfg)
        dx = math.cos(th) * tx + math.sin(th) * rx
        dy = math.cos(th) * ty + math.sin(th) * ry
        thrust = (pf["mdot"] * pf["ve"] + (pf["pe"] - pa) * pf["ae_each"] * pf["count"])
        g_acc = -MU_EARTH / (r * r)
        ax = g_acc * rx + thrust * dx / mass
        ay = g_acc * ry + thrust * dy / mass
        # Drag acts against the velocity relative to the co-rotating atmosphere, not the inertial velocity.
        vrx, vry = vvx - w_atm * yy, vvy + w_atm * xx
        v = math.hypot(vrx, vry)
        if v > 0:
            rho = RHO_SEA * math.exp(-max(alt, 0.0) / SCALE_HEIGHT)
            drag = 0.5 * rho * v * v * cfg.cd * cfg.ref_area_m2
            ax -= drag * vrx / v / mass
            ay -= drag * vry / v / mass
        return ax, ay

    def rk4(xx, yy, vvx, vvy, h, tt, mass, pf):
        def f(a, b, c, d, tq):
            ax, ay = accel(a, b, c, d, tq, mass, pf)
            return c, d, ax, ay

        k1 = f(xx, yy, vvx, vvy, tt)
        k2 = f(xx + 0.5 * h * k1[0], yy + 0.5 * h * k1[1], vvx + 0.5 * h * k1[2], vvy + 0.5 * h * k1[3], tt + 0.5 * h)
        k3 = f(xx + 0.5 * h * k2[0], yy + 0.5 * h * k2[1], vvx + 0.5 * h * k2[2], vvy + 0.5 * h * k2[3], tt + 0.5 * h)
        k4 = f(xx + h * k3[0], yy + h * k3[1], vvx + h * k3[2], vvy + h * k3[3], tt + h)
        xn = xx + h / 6.0 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0])
        yn = yy + h / 6.0 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1])
        vxn = vvx + h / 6.0 * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2])
        vyn = vvy + h / 6.0 * (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3])
        return xn, yn, vxn, vyn

    def sample(tt, xx, yy, vvx, vvy, mass, stage_idx, thrust_kN, pitch_deg):
        r = math.hypot(xx, yy)
        alt = r - R_EARTH
        v = math.hypot(vvx, vvy)
        v_air = math.hypot(vvx - w_atm * yy, vvy + w_atm * xx)
        rho = RHO_SEA * math.exp(-max(alt, 0.0) / SCALE_HEIGHT)
        q = 0.5 * rho * v_air * v_air
        return {
            "t": round(tt, 2),
            "alt_km": alt / 1000.0,
            "speed_ms": v,
            "downrange_km": R_EARTH * math.atan2(xx, yy) / 1000.0,
            "q_kPa": q / 1000.0,
            "mass_kg": mass,
            "thrust_kN": thrust_kN,
            "pitch_deg": pitch_deg,
            "stage": stage_idx + 1,
        }

    while t < cfg.max_time_s and k < n:
        alt = math.hypot(x, y) - R_EARTH
        if t > 5.0 and alt < 0.0:
            status = "crashed"
            break

        pf = perfs[k]
        mdot = pf["mdot"]
        h = min(cfg.dt, prop_left / mdot)
        x, y, vx, vy = rk4(x, y, vx, vy, h, t, m, pf)
        burned = mdot * h
        prop_left -= burned
        m -= burned
        t += h
        step += 1

        alt_now = math.hypot(x, y) - R_EARTH
        v_now = math.hypot(vx, vy)
        rho_now = RHO_SEA * math.exp(-max(alt_now, 0.0) / SCALE_HEIGHT)
        v_air_now = math.hypot(vx - w_atm * y, vy + w_atm * x)
        q_now = 0.5 * rho_now * v_air_now * v_air_now / 1000.0
        if q_now > max_q["q_kPa"]:
            max_q = {"q_kPa": q_now, "t_s": t, "alt_km": alt_now / 1000.0}

        stage_done = prop_left <= 1e-6
        if stage_done:
            m -= pf["dry_total"]
            stage_events.append({"stage": k + 1, "t_s": round(t, 1), "alt_km": alt_now / 1000.0,
                                 "speed_ms": v_now})
            k += 1
            if k < n:
                prop_left = perfs[k]["prop"]

        if step % cfg.record_every == 0 or stage_done:
            thr = (pf["mdot"] * pf["ve"] + (pf["pe"] - P_SEA * math.exp(-max(alt_now, 0) / SCALE_HEIGHT)) * pf["ae_each"] * pf["count"]) / 1000.0
            r_ = math.hypot(x, y)
            pitch_deg = math.degrees(pitch_angle(t, cfg))
            series.append(sample(t, x, y, vx, vy, m, min(k, n - 1), thr, pitch_deg))

    final_alt_km = (math.hypot(x, y) - R_EARTH) / 1000.0
    meco = {"t_s": t, "alt_km": final_alt_km, "speed_ms": math.hypot(vx, vy)}
    if status == "running":
        status = "burnout"

    orbit = orbital_elements(x, y, vx, vy)
    orbit_ok = bool(orbit and orbit["perigee_km"] >= 120.0)
    if status == "burnout" and not orbit_ok:
        status = "suborbital"
    elif status == "burnout" and orbit_ok:
        status = "orbit"

    # Circularisation delta-v: horizontal burn at apogee that raises perigee to the apogee radius
    circ_dv = None
    if orbit_ok:
        a_m = orbit["semi_major_km"] * 1000.0
        r_ap = R_EARTH + orbit["apogee_km"] * 1000.0
        v_ap = math.sqrt(MU_EARTH * (2.0 / r_ap - 1.0 / a_m))
        circ_dv = max(0.0, math.sqrt(MU_EARTH / r_ap) - v_ap)

    # Downsample series to <= 600 points for transport
    stride = max(1, len(series) // 600)
    series_out = series[::stride]

    return {
        "status": status,
        "liftoff_mass_kg": liftoff_mass,
        "twr_liftoff": twr_liftoff,
        "ideal_dv_ms": ideal_dv,
        "ideal_dv_by_stage_ms": ideal_dv_stage,
        "meco": meco,
        "orbit": orbit,
        "orbit_achieved": orbit_ok,
        "circularisation_dv_ms": circ_dv,
        "max_q": max_q,
        "stage_events": stage_events,
        "stage_burn_times_s": [p["burn_time"] for p in perfs],
        "series": series_out,
    }


# ---------------------------------------------------------------- launch windows
def _site_ra_offsets(lat_deg: float, inc_deg: float):
    """Right ascension offset (from RAAN) at which the orbital plane passes over a latitude.

    Returns list of (pass_name, offset_rad, inertial_azimuth_deg). Empty if the latitude
    is outside the reach of the inclination (|lat| > inc).
    """
    phi = math.radians(lat_deg)
    i = math.radians(inc_deg)
    s = math.sin(phi) / math.sin(i) if abs(math.sin(i)) > 1e-9 else 2.0
    if abs(s) > 1.0:
        return []
    u_a = math.asin(s)
    cos_u_a = math.cos(u_a)
    out = []
    # ascending pass (northbound) and descending pass (southbound)
    off_a = math.atan2(math.cos(i) * s, cos_u_a)
    off_d = math.atan2(math.cos(i) * s, -cos_u_a)
    az_a = math.degrees(math.asin(max(-1.0, min(1.0, math.cos(i) / math.cos(phi))))) if abs(math.cos(phi)) > 1e-9 else 90.0
    out.append(("ascending", off_a, az_a))
    out.append(("descending", off_d, 180.0 - az_a))
    return out


def launch_windows(lat_deg: float, lon_deg: float, inc_deg: float, raan_deg: float,
                   gmst0_deg: float, alt_km: float, hours: float = 24.0) -> dict:
    """Times within the horizon when the launch site lies in the target orbital plane.

    Site right ascension advances at the sidereal rate. The plane contains the site
    when RA_site == RAAN + offset (for each pass). Also returns the inertial and
    Earth-relative launch azimuths needed for a direct ascent.
    """
    if abs(lat_deg) > inc_deg + 1e-9:
        return {"reachable": False, "windows": [],
                "message": "Site latitude is outside the reach of this inclination; a dog-leg manoeuvre is required."}

    omega_deg_s = 360.0 / SIDEREAL_DAY_S
    v_c = math.sqrt(MU_EARTH / (R_EARTH + alt_km * 1000.0))
    v_rot = OMEGA_EARTH * R_EARTH * math.cos(math.radians(lat_deg))
    windows = []
    for name, off_rad, az_in in _site_ra_offsets(lat_deg, inc_deg):
        target_ra = raan_deg + math.degrees(off_rad)
        site_ra0 = lon_deg + gmst0_deg
        delta = (target_ra - site_ra0) % 360.0
        t_first = delta / omega_deg_s
        # Earth-fixed azimuth: remove the site's eastward rotation from the inertial velocity
        az_r = math.radians(az_in)
        v_east_in = v_c * math.sin(az_r)
        v_north_in = v_c * math.cos(az_r)
        v_east_rel = v_east_in - v_rot
        az_earth = math.degrees(math.atan2(v_east_rel, v_north_in)) % 360.0
        windows.append({
            "pass": name,
            "time_s": t_first,
            "time_h": t_first / 3600.0,
            "inertial_azimuth_deg": az_in,
            "earth_azimuth_deg": az_earth,
            "earth_rotation_boost_ms": v_rot,
            "required_inertial_speed_ms": v_c,
        })

    # Keep only events within the horizon, repeating each pass once per sidereal day
    horizon_s = hours * 3600.0
    out = []
    for w in windows:
        t = w["time_s"]
        while t <= horizon_s:
            c = dict(w)
            c["time_s"] = t
            c["time_h"] = t / 3600.0
            out.append(c)
            t += SIDEREAL_DAY_S         # each pass (ascending / descending) recurs once per sidereal day
    out.sort(key=lambda d: d["time_s"])
    return {"reachable": True, "windows": out}
