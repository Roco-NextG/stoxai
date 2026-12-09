"""
beckhoff_service.py
====================
Thin CLI wrapper around beckhoff_analyzer.py, meant to be spawned once per
upload by the Node backend (routes/beckhoff.js). It runs analyze() exactly
once and writes everything the web app needs to a job folder:

    report.xlsx, detail.xlsx, <chart>.png (x4), result.json

result.json carries meta, key_summary, the accumulated-energy final value and
the raw-counts warning flag, so Node never has to re-run the analysis to
answer a later download request - it just reads these cached files.

Usage:
    python3 beckhoff_service.py <csv_path> --test-name "..." --product-name "..." --out-dir <dir>

Exits 0 and writes result.json on success. On failure, writes result.json
with an "error" key (short, user-safe message) and exits 1; the full
traceback goes to stderr for server-side logs only.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import traceback

from beckhoff_analyzer import AnalyzerConfig, analyze


def _energy_final_wh(res) -> float | None:
    if "EnergyConsumptionAcc" not in res.df.columns:
        return None
    e = res.df["EnergyConsumptionAcc"].dropna()
    if not len(e):
        return None
    return float(e.iloc[-1])


def run(csv_path: str, test_name: str, product_name: str, out_dir: str) -> dict:
    os.makedirs(out_dir, exist_ok=True)
    cfg = AnalyzerConfig(test_name=test_name, product_name=product_name)
    res = analyze(csv_path, cfg)

    res.save_report(os.path.join(out_dir, "report.xlsx"))
    res.save_detail(os.path.join(out_dir, "detail.xlsx"))
    for name, png in res.charts().items():
        with open(os.path.join(out_dir, f"{name}.png"), "wb") as f:
            f.write(png)

    raw_counts_warning = (not res.meta["torque_converted_to_Nm"]) and ("Torque" in res.df.columns)

    return {
        "meta": res.meta,
        "key_summary": json.loads(res.key_summary.round(4).to_json(orient="records")),
        "energy_final_wh": _energy_final_wh(res),
        "raw_counts_warning": raw_counts_warning,
    }


def main(argv=None) -> None:
    p = argparse.ArgumentParser(description="Run one Beckhoff log analysis and cache its outputs")
    p.add_argument("csv_path")
    p.add_argument("--test-name", default="")
    p.add_argument("--product-name", default="")
    p.add_argument("--out-dir", required=True)
    a = p.parse_args(argv)

    result_path = os.path.join(a.out_dir, "result.json")
    try:
        os.makedirs(a.out_dir, exist_ok=True)
        result = run(a.csv_path, a.test_name, a.product_name, a.out_dir)
        with open(result_path, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False)
        sys.exit(0)
    except ValueError as e:
        # Known, user-facing failure (e.g. missing TestTime column).
        with open(result_path, "w", encoding="utf-8") as f:
            json.dump({"error": str(e)}, f, ensure_ascii=False)
        print(f"[beckhoff_service] ValueError: {e}", file=sys.stderr)
        sys.exit(1)
    except Exception as e:  # noqa: BLE001 - last resort, must not crash the server
        with open(result_path, "w", encoding="utf-8") as f:
            json.dump({"error": "internal analysis error"}, f, ensure_ascii=False)
        print(f"[beckhoff_service] {type(e).__name__}: {e}", file=sys.stderr)
        traceback.print_exc(file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
