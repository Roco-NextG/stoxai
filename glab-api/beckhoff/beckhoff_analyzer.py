"""
beckhoff_analyzer.py
====================
Analysis of test-bench log files (Beckhoff PLC) at GEZE.

Designed to be used from the command line or imported into a web application:
no tkinter, no windows (plt.show) and no files written next to the source file
unless asked. Every function takes and returns DataFrames / dicts / bytes, so
it can be called from any backend (FastAPI, Flask, Django...).

Typical use
-----------
    from beckhoff_analyzer import AnalyzerConfig, analyze

    cfg = AnalyzerConfig(torque_k=0.00036, torque_offset=126.14)   # optional
    res = analyze("log.csv", cfg)

    res.summary                 # min / max / mean / std per signal
    res.cycles                  # one row per cycle (torque peaks, current, ...)
    res.meta                    # rows, duration, cycles, start/end time, ...
    res.charts()                # dict name -> PNG bytes (the 4 report charts)
    res.save_report("report.xlsx")   # compact report: key values + charts
    res.save_detail("detail.xlsx")   # downloadable detail: statistics + cycles
    res.to_json()               # everything serialisable, for a front-end

Command line
------------
    python beckhoff_analyzer.py log.csv --k 0.00036 --offset 126.14
        -> log_report.xlsx and log_detail.xlsx next to the log
"""
from __future__ import annotations

import argparse
import io
import json
import os
from dataclasses import dataclass, field
from typing import Dict, List, Optional

import numpy as np
import pandas as pd

import matplotlib

matplotlib.use("Agg")  # headless: safe on a server
import matplotlib.pyplot as plt  # noqa: E402

# --------------------------------------------------------------------------- #
# Units and columns
# --------------------------------------------------------------------------- #

UNITS: Dict[str, str] = {
    "AngularPosition": "°",
    "AngularSpeed": "°/s",
    "AngularAcceleration": "°/s²",
    "DCMotorVoltage": "V",
    "DCMotorCurrent": "mA",
    "DCUVoltage": "V",
    "DCUCurrent": "mA",
    "MotorTemp": "°C",
    "DCUTemp": "°C",
    "RoomTemp": "°C",
    "RoomHumidity": "%",
    "Torque": "counts (raw)",
    "Torque_Nm": "Nm",
    "EnergyConsumption": "W",
    "EnergyConsumptionCycle": "W",
    "EnergyConsumptionAcc": "Wh",
}

NUMERIC_COLS = [
    "TargetPosition", "Tolerance", "ReversePosition", "EmStop1Position",
    "EmStop2Position", "AngularPosition", "AngularSpeed", "AngularAcceleration",
    "Cycles", "CurrentCycles", "DCMotorVoltage", "DCMotorCurrent", "DCUVoltage",
    "DCUCurrent", "MotorTemp", "DCUTemp", "RoomTemp", "RoomHumidity", "Torque",
    "EnergyConsumption", "EnergyConsumptionCycle", "EnergyConsumptionAcc",
]
TEXT_COLS = ["TimeStamp", "TestTime"]

# Signals shown in the compact report summary (in this order)
REPORT_SIGNALS = [
    "Torque_Nm", "Torque", "AngularPosition", "AngularSpeed", "AngularAcceleration",
    "DCMotorCurrent", "DCMotorVoltage", "MotorTemp", "DCUTemp",
]


@dataclass
class AnalyzerConfig:
    # Raw torque -> Nm conversion:  Nm = k * raw + offset.
    # If torque_k is None and the file holds raw counts, no Torque_Nm column is created.
    torque_k: Optional[float] = None
    torque_offset: float = 0.0
    # "auto": |median| > 1000 means raw counts; use "raw" / "nm" to force it.
    torque_kind: str = "auto"

    # Cycles drawn in the detailed charts.
    plot_first_cycle: int = 100
    plot_num_cycles: int = 4
    # Max points per series in charts (min/max decimation: peaks are never lost).
    max_points: int = 4000
    # First and last cycles are flagged as not representative.
    flag_partial_cycles: bool = True
    dpi: int = 130
    decimal: str = "."
    delimiter: str = ";"

    # Optional labels, purely cosmetic: shown in the report (Summary sheet) and
    # in the chart titles when set. Never used for any calculation.
    test_name: Optional[str] = None
    product_name: Optional[str] = None


# --------------------------------------------------------------------------- #
# Loading
# --------------------------------------------------------------------------- #

def _read_csv(source, cfg: AnalyzerConfig) -> pd.DataFrame:
    """Read only the needed columns, with numeric dtypes straight away."""
    head = pd.read_csv(source, sep=cfg.delimiter, nrows=0)
    skip = 0
    if "TestTime" not in head.columns:  # header shifted by one row
        if hasattr(source, "seek"):
            source.seek(0)
        head = pd.read_csv(source, sep=cfg.delimiter, nrows=0, skiprows=1)
        skip = 1
    if hasattr(source, "seek"):
        source.seek(0)

    head.columns = head.columns.str.strip()
    wanted = [c for c in NUMERIC_COLS + TEXT_COLS if c in head.columns]
    dtypes = {c: "float64" for c in wanted if c in NUMERIC_COLS}
    dtypes.update({c: "string" for c in wanted if c in TEXT_COLS})
    return pd.read_csv(source, sep=cfg.delimiter, decimal=cfg.decimal, usecols=wanted,
                       dtype=dtypes, skiprows=skip, engine="c")


def load_log(source, cfg: Optional[AnalyzerConfig] = None) -> pd.DataFrame:
    """Load a CSV / XLS(X) log (path or file-like object)."""
    cfg = cfg or AnalyzerConfig()
    name = str(getattr(source, "name", source)).lower()
    if name.endswith((".xls", ".xlsx")):
        df = pd.read_excel(source)
        df.columns = df.columns.astype(str).str.strip()
    else:
        df = _read_csv(source, cfg)
    if "TestTime" not in df.columns:
        raise ValueError("The file has no 'TestTime' column.")
    return df


# --------------------------------------------------------------------------- #
# Preparation (fully vectorised)
# --------------------------------------------------------------------------- #

def _time_to_seconds(s: pd.Series) -> np.ndarray:
    """'h:mm:ss.fff' (or a plain number, comma or dot) -> seconds. No loops."""
    s = s.astype("string").str.strip().str.replace(",", ".", regex=False)
    out = pd.to_timedelta(s, errors="coerce").dt.total_seconds().to_numpy(dtype="float64")
    bad = np.isnan(out)
    if bad.any():
        out[bad] = pd.to_numeric(s[bad], errors="coerce").to_numpy(dtype="float64")
    return out


def _continuous(t: np.ndarray) -> np.ndarray:
    """If the counter resets (t drops), add the last value so time keeps growing."""
    d = np.diff(t, prepend=t[0])
    reset = d < -1e-9
    if not reset.any():
        return t
    return t + np.cumsum(np.where(reset, np.roll(t, 1), 0.0))


def prepare(df: pd.DataFrame, cfg: Optional[AnalyzerConfig] = None) -> pd.DataFrame:
    cfg = cfg or AnalyzerConfig()
    df = df.copy()
    df["t_s"] = _continuous(_time_to_seconds(df["TestTime"]))

    # Torque in Nm: used as is if already in Nm; converted if raw and K is given.
    if "Torque" in df.columns:
        kind = cfg.torque_kind.lower()
        if kind == "auto":
            kind = "raw" if abs(float(df["Torque"].median())) > 1000 else "nm"
        if kind == "nm":
            df = df.rename(columns={"Torque": "Torque_Nm"})
        elif cfg.torque_k is not None:
            df["Torque_Nm"] = df["Torque"] * cfg.torque_k + cfg.torque_offset
    return df


def torque_column(df: pd.DataFrame) -> Optional[str]:
    if "Torque_Nm" in df.columns:
        return "Torque_Nm"
    return "Torque" if "Torque" in df.columns else None


# --------------------------------------------------------------------------- #
# Metrics
# --------------------------------------------------------------------------- #

def summarize(df: pd.DataFrame, signals: Optional[List[str]] = None) -> pd.DataFrame:
    """Min, max, range, mean, std and time of min/max for each signal."""
    t = df["t_s"].to_numpy()
    cols = signals or [c for c in UNITS if c in df.columns and c != "EnergyConsumptionAcc"]
    rows = []
    for c in cols:
        if c not in df.columns:
            continue
        x = df[c].to_numpy(dtype="float64")
        if np.isnan(x).all():
            continue
        imax, imin = int(np.nanargmax(x)), int(np.nanargmin(x))
        rows.append({
            "Signal": c, "Unit": UNITS.get(c, ""),
            "Minimum": x[imin], "Maximum": x[imax], "Range": x[imax] - x[imin],
            "Mean": np.nanmean(x), "Std dev": np.nanstd(x),
            "Time of min (s)": t[imin], "Time of max (s)": t[imax],
        })
    if signals is None and "EnergyConsumptionAcc" in df.columns:
        e = df["EnergyConsumptionAcc"].dropna()
        if len(e):
            rows.append({"Signal": "EnergyConsumptionAcc", "Unit": "Wh",
                         "Minimum": e.iloc[0], "Maximum": e.iloc[-1], "Range": e.iloc[-1] - e.iloc[0],
                         "Mean": np.nan, "Std dev": np.nan,
                         "Time of min (s)": np.nan, "Time of max (s)": np.nan})
    return pd.DataFrame(rows)


def cycle_table(df: pd.DataFrame, cfg: Optional[AnalyzerConfig] = None) -> pd.DataFrame:
    """One row per cycle: duration, torque peaks, speed, current, temperature, energy."""
    cfg = cfg or AnalyzerConfig()
    if "CurrentCycles" not in df.columns:
        return pd.DataFrame()
    g = df.groupby("CurrentCycles", sort=True)
    out = pd.DataFrame({"start_s": g["t_s"].min(), "end_s": g["t_s"].max()})
    out["duration_s"] = out["end_s"] - out["start_s"]

    tq = torque_column(df)
    spec = {}
    if tq:
        spec.update({f"{tq}_max": (tq, "max"), f"{tq}_min": (tq, "min"), f"{tq}_mean": (tq, "mean")})
    if "AngularPosition" in df.columns:
        spec.update({"position_max": ("AngularPosition", "max"), "position_min": ("AngularPosition", "min")})
    if "AngularSpeed" in df.columns:
        spec.update({"speed_max": ("AngularSpeed", "max"), "speed_min": ("AngularSpeed", "min")})
    if "DCMotorCurrent" in df.columns:
        spec.update({"motor_current_max_mA": ("DCMotorCurrent", "max"),
                     "motor_current_mean_mA": ("DCMotorCurrent", "mean")})
    if "MotorTemp" in df.columns:
        spec["motor_temp_end"] = ("MotorTemp", "last")
    if "DCUTemp" in df.columns:
        spec["dcu_temp_end"] = ("DCUTemp", "last")
    if "EnergyConsumptionCycle" in df.columns:
        spec["energy_cycle_max_W"] = ("EnergyConsumptionCycle", "max")
    if spec:
        out = out.join(g.agg(**spec))
    if tq:
        out[f"{tq}_peak_to_peak"] = out[f"{tq}_max"] - out[f"{tq}_min"]

    out["representative"] = True
    if cfg.flag_partial_cycles and len(out) > 2:
        # First cycle starts from rest and the last one is cut short.
        med = out["duration_s"].median()
        out["representative"] = (out["duration_s"] > 0.9 * med) & (out["duration_s"] < 1.1 * med)
        out.iloc[0, out.columns.get_loc("representative")] = False
        out.iloc[-1, out.columns.get_loc("representative")] = False
    return out.reset_index().rename(columns={"CurrentCycles": "cycle"})


def torque_envelope(df: pd.DataFrame, cycles: pd.DataFrame, n: int = 400) -> Optional[pd.DataFrame]:
    """Mean/min/max torque curve across all representative cycles, resampled to n points (phase 0-1)."""
    tq = torque_column(df)
    if tq is None or cycles.empty:
        return None
    ok = set(cycles.loc[cycles["representative"], "cycle"])
    sub = df[df["CurrentCycles"].isin(ok)]
    if sub.empty:
        return None
    t, y, cyc = sub["t_s"].to_numpy(), sub[tq].to_numpy(), sub["CurrentCycles"].to_numpy()
    idx = np.flatnonzero(np.r_[True, cyc[1:] != cyc[:-1], True])
    x = np.linspace(0, 1, n)
    curves = []
    for a, b in zip(idx[:-1], idx[1:]):
        if b - a < 5:
            continue
        tt = t[a:b] - t[a]
        curves.append(np.interp(x, tt / tt[-1], y[a:b]))
    if not curves:
        return None
    c = np.vstack(curves)
    return pd.DataFrame({"phase": x, "mean": c.mean(0), "min": c.min(0), "max": c.max(0),
                         "p5": np.percentile(c, 5, axis=0), "p95": np.percentile(c, 95, axis=0)})


def meta_info(df: pd.DataFrame, cycles: pd.DataFrame, cfg: AnalyzerConfig) -> dict:
    m = {
        "rows": int(len(df)),
        "duration_s": float(df["t_s"].iloc[-1] - df["t_s"].iloc[0]),
        "median_sample_time_s": float(np.nanmedian(np.diff(df["t_s"].to_numpy()))),
        "cycles_recorded": int(len(cycles)),
        "cycles_representative": int(cycles["representative"].sum()) if len(cycles) else 0,
        "torque_converted_to_Nm": "Torque_Nm" in df.columns,
        "torque_k_Nm_per_count": cfg.torque_k,
        "torque_offset_Nm": cfg.torque_offset,
    }
    if "TimeStamp" in df.columns:
        m["test_start"], m["test_end"] = str(df["TimeStamp"].iloc[0]), str(df["TimeStamp"].iloc[-1])
    return m


# --------------------------------------------------------------------------- #
# Min/max decimation (keeps the peaks)
# --------------------------------------------------------------------------- #

def minmax_decimate(x: np.ndarray, y: np.ndarray, max_points: int):
    """Reduce to ~max_points keeping the minimum and maximum of each bucket."""
    n = len(x)
    if n <= max_points:
        return x, y
    edges = np.linspace(0, n, max_points // 2 + 1, dtype=int)
    keep = []
    for a, b in zip(edges[:-1], edges[1:]):
        if b <= a:
            continue
        seg = y[a:b]
        if np.isnan(seg).all():
            continue
        keep.extend(sorted({a + int(np.nanargmin(seg)), a + int(np.nanargmax(seg))}))
    keep = np.asarray(keep)
    return x[keep], y[keep]


def series_for_web(df: pd.DataFrame, col: str, max_points: int = 4000, mask=None) -> dict:
    """Series ready for a front-end chart library: {'x': [...], 'y': [...]}."""
    d = df if mask is None else df[mask]
    x, y = minmax_decimate(d["t_s"].to_numpy(), d[col].to_numpy(dtype="float64"), max_points)
    return {"x": np.round(x, 3).tolist(), "y": np.round(y, 4).tolist()}


# --------------------------------------------------------------------------- #
# Charts (the 4 report charts)
# --------------------------------------------------------------------------- #

def _png(fig, dpi) -> bytes:
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=dpi, bbox_inches="tight")
    plt.close(fig)
    return buf.getvalue()


def _cycle_window(df: pd.DataFrame, cfg: AnalyzerConfig) -> pd.DataFrame:
    """Rows of the cycles to draw; falls back to the first full cycles if those do not exist."""
    if "CurrentCycles" not in df.columns:
        return df.iloc[:3000]
    first = cfg.plot_first_cycle
    d = df[df["CurrentCycles"].between(first, first + cfg.plot_num_cycles - 1)]
    if d.empty:
        first = int(df["CurrentCycles"].min()) + 1
        d = df[df["CurrentCycles"].between(first, first + cfg.plot_num_cycles - 1)]
    return d if not d.empty else df.iloc[:3000]


def _line(ax, d, col, cfg, color, label=None):
    x, y = minmax_decimate(d["t_s"].to_numpy(), d[col].to_numpy(dtype="float64"), cfg.max_points)
    ax.plot(x, y, lw=0.9, color=color, label=label or col)


def _cycles_title(d: pd.DataFrame) -> str:
    if "CurrentCycles" in d.columns and len(d):
        return f"cycles {int(d['CurrentCycles'].min())}–{int(d['CurrentCycles'].max())}"
    return "first samples"


def _title(cfg: AnalyzerConfig, base: str) -> str:
    """Prefix a chart title with product/test name when they were given."""
    prefix = " – ".join([p for p in (cfg.product_name, cfg.test_name) if p])
    return f"{prefix} – {base}" if prefix else base


def chart_position_torque(df, cfg):
    tq = torque_column(df)
    d = _cycle_window(df, cfg)
    fig, ax1 = plt.subplots(figsize=(11, 4.6))
    _line(ax1, d, "AngularPosition", cfg, "tab:blue")
    ax1.set_ylabel("Position (°)", color="tab:blue"); ax1.tick_params(axis="y", labelcolor="tab:blue")
    ax1.set_xlabel("Time (s)"); ax1.grid(alpha=0.3)
    if tq:
        ax2 = ax1.twinx()
        _line(ax2, d, tq, cfg, "tab:purple")
        ax2.set_ylabel(f"Torque ({UNITS[tq]})", color="tab:purple"); ax2.tick_params(axis="y", labelcolor="tab:purple")
    ax1.set_title(_title(cfg, f"Position and torque – {_cycles_title(d)}"))
    fig.tight_layout()
    return _png(fig, cfg.dpi)


def chart_temperatures(df, cfg):
    fig, ax = plt.subplots(figsize=(11, 4.6))
    for col, color in (("MotorTemp", "tab:red"), ("DCUTemp", "tab:blue")):
        if col in df.columns:
            _line(ax, df, col, cfg, color)
    ax.set_xlabel("Time (s)"); ax.set_ylabel("Temperature (°C)")
    ax.grid(alpha=0.3); ax.legend(); ax.set_title(_title(cfg, "Motor and DCU temperature – full test"))
    fig.tight_layout()
    return _png(fig, cfg.dpi)


def chart_position_speed_acceleration(df, cfg):
    d = _cycle_window(df, cfg)
    panels = [("AngularPosition", "Position (°)", "tab:blue"),
              ("AngularSpeed", "Speed (°/s)", "tab:red"),
              ("AngularAcceleration", "Acceleration (°/s²)", "tab:green")]
    fig, axes = plt.subplots(3, 1, figsize=(11, 7.5), sharex=True)
    for ax, (col, label, color) in zip(axes, panels):
        if col in d.columns:
            _line(ax, d, col, cfg, color)
        ax.set_ylabel(label); ax.grid(alpha=0.3)
    axes[-1].set_xlabel("Time (s)")
    axes[0].set_title(_title(cfg, f"Position, speed and acceleration – {_cycles_title(d)}"))
    fig.tight_layout()
    return _png(fig, cfg.dpi)


def chart_motor_voltage_current(df, cfg):
    d = _cycle_window(df, cfg)
    fig, ax1 = plt.subplots(figsize=(11, 4.6))
    _line(ax1, d, "DCMotorCurrent", cfg, "tab:purple")
    ax1.set_ylabel(f"Motor current ({UNITS['DCMotorCurrent']})", color="tab:purple")
    ax1.tick_params(axis="y", labelcolor="tab:purple")
    ax2 = ax1.twinx()
    _line(ax2, d, "DCMotorVoltage", cfg, "tab:orange")
    ax2.set_ylabel(f"Motor voltage ({UNITS['DCMotorVoltage']})", color="tab:orange")
    ax2.tick_params(axis="y", labelcolor="tab:orange")
    ax1.set_xlabel("Time (s)"); ax1.grid(alpha=0.3)
    ax1.set_title(_title(cfg, f"Motor voltage and current – {_cycles_title(d)}"))
    fig.tight_layout()
    return _png(fig, cfg.dpi)


CHART_FUNCS = {
    "position_torque": chart_position_torque,
    "temperatures": chart_temperatures,
    "position_speed_acceleration": chart_position_speed_acceleration,
    "motor_voltage_current": chart_motor_voltage_current,
}
CHART_SHEETS = {
    "position_torque": "Position_Torque",
    "temperatures": "Temperatures",
    "position_speed_acceleration": "Pos_Speed_Acc",
    "motor_voltage_current": "Motor_V_I",
}


# --------------------------------------------------------------------------- #
# Result
# --------------------------------------------------------------------------- #

@dataclass
class Result:
    df: pd.DataFrame = field(repr=False)
    cfg: AnalyzerConfig
    summary: pd.DataFrame          # all signals (goes to the detail file)
    key_summary: pd.DataFrame      # compact table for the report
    cycles: pd.DataFrame
    envelope: Optional[pd.DataFrame]
    meta: dict

    def charts(self) -> Dict[str, bytes]:
        out = {}
        for name, fn in CHART_FUNCS.items():
            if name == "position_torque" and torque_column(self.df) is None:
                continue
            out[name] = fn(self.df, self.cfg)
        return out

    # ---- compact report ------------------------------------------------- #
    def save_report(self, path_or_buffer) -> None:
        charts = self.charts()
        with pd.ExcelWriter(path_or_buffer, engine="xlsxwriter") as xw:
            wb = xw.book
            bold = wb.add_format({"bold": True})
            info = pd.DataFrame([
                ("Test name", self.cfg.test_name or ""),
                ("Product name", self.cfg.product_name or ""),
                ("Rows", self.meta["rows"]),
                ("Test duration (s)", round(self.meta["duration_s"], 1)),
                ("Cycles recorded", self.meta["cycles_recorded"]),
                ("Test start", self.meta.get("test_start", "")),
                ("Test end", self.meta.get("test_end", "")),
                ("Torque converted to Nm", "yes" if self.meta["torque_converted_to_Nm"] else "no"),
                ("Torque K (Nm/count)", self.meta["torque_k_Nm_per_count"] or ""),
                ("Torque offset (Nm)", self.meta["torque_offset_Nm"] if self.meta["torque_k_Nm_per_count"] else ""),
            ], columns=["Item", "Value"])
            info.to_excel(xw, sheet_name="Summary", index=False)
            start = len(info) + 3
            ws = xw.sheets["Summary"]
            ws.write(start - 1, 0, "Key values", bold)
            self.key_summary[["Signal", "Unit", "Minimum", "Maximum", "Range", "Mean"]].to_excel(
                xw, sheet_name="Summary", index=False, startrow=start, float_format="%.3f")
            if "EnergyConsumptionAcc" in self.df.columns:
                e = self.df["EnergyConsumptionAcc"].dropna()
                if len(e):
                    row = start + len(self.key_summary) + 2
                    ws.write(row, 0, "EnergyConsumptionAcc – final value")
                    ws.write(row, 1, "Wh")
                    ws.write(row, 2, float(e.iloc[-1]))
            ws.set_column(0, 0, 34); ws.set_column(1, 6, 14)

            for name, png in charts.items():
                sheet = wb.add_worksheet(CHART_SHEETS[name])
                sheet.insert_image("B2", f"{name}.png", {"image_data": io.BytesIO(png)})

    # ---- downloadable detail ---------------------------------------------- #
    def save_detail(self, path_or_buffer) -> None:
        with pd.ExcelWriter(path_or_buffer, engine="xlsxwriter") as xw:
            info = pd.DataFrame([
                ("Test name", self.cfg.test_name or ""),
                ("Product name", self.cfg.product_name or ""),
            ], columns=["Item", "Value"])
            info.to_excel(xw, sheet_name="Info", index=False)
            xw.sheets["Info"].set_column(0, 1, 28)
            self.summary.to_excel(xw, sheet_name="Statistics", index=False, float_format="%.3f")
            self.cycles.to_excel(xw, sheet_name="Cycles", index=False, float_format="%.3f")
            if self.envelope is not None:
                self.envelope.to_excel(xw, sheet_name="Torque_envelope", index=False, float_format="%.3f")
            for ws in xw.sheets.values():
                ws.set_column(0, 25, 18); ws.freeze_panes(1, 0)

    # ---- web ------------------------------------------------------------------ #
    def to_json(self, include_series: bool = False) -> str:
        d = {
            "meta": self.meta,
            "key_summary": json.loads(self.key_summary.to_json(orient="records")),
            "summary": json.loads(self.summary.to_json(orient="records")),
            "cycles": json.loads(self.cycles.to_json(orient="records")),
        }
        if self.envelope is not None:
            d["envelope"] = self.envelope.round(4).to_dict(orient="list")
        if include_series:
            tq = torque_column(self.df)
            win = _cycle_window(self.df, self.cfg)
            cols = [c for c in (tq, "AngularPosition", "AngularSpeed", "AngularAcceleration",
                                "DCMotorCurrent", "DCMotorVoltage") if c and c in self.df.columns]
            d["cycle_series"] = {c: series_for_web(win, c, self.cfg.max_points) for c in cols}
            d["temperature_series"] = {c: series_for_web(self.df, c, self.cfg.max_points)
                                       for c in ("MotorTemp", "DCUTemp") if c in self.df.columns}
        return json.dumps(d, ensure_ascii=False, default=float)


# --------------------------------------------------------------------------- #
# Main API
# --------------------------------------------------------------------------- #

def analyze(source, cfg: Optional[AnalyzerConfig] = None) -> Result:
    cfg = cfg or AnalyzerConfig()
    df = prepare(load_log(source, cfg), cfg)
    cycles = cycle_table(df, cfg)
    return Result(
        df=df, cfg=cfg,
        summary=summarize(df),
        key_summary=summarize(df, [c for c in REPORT_SIGNALS if c in df.columns]),
        cycles=cycles, envelope=torque_envelope(df, cycles), meta=meta_info(df, cycles, cfg),
    )


def main(argv: Optional[List[str]] = None) -> None:
    p = argparse.ArgumentParser(description="Beckhoff test log analysis")
    p.add_argument("file")
    p.add_argument("--k", type=float, default=None, help="Torque K factor (Nm per raw count)")
    p.add_argument("--offset", type=float, default=0.0, help="Torque offset (Nm)")
    p.add_argument("--out-dir", default=None, help="Output folder (default: next to the log)")
    a = p.parse_args(argv)

    res = analyze(a.file, AnalyzerConfig(torque_k=a.k, torque_offset=a.offset))
    print(json.dumps(res.meta, indent=2, ensure_ascii=False, default=str))
    print(res.key_summary.round(2).to_string(index=False))
    base = os.path.splitext(os.path.basename(a.file))[0]
    folder = a.out_dir or os.path.dirname(os.path.abspath(a.file))
    os.makedirs(folder, exist_ok=True)
    report, detail = os.path.join(folder, base + "_report.xlsx"), os.path.join(folder, base + "_detail.xlsx")
    res.save_report(report)
    res.save_detail(detail)
    print("Report:", report)
    print("Detail:", detail)


if __name__ == "__main__":
    main()
