"""
Unit tests for beckhoff_analyzer.py / beckhoff_service.py.

Run from glab-api/beckhoff/ with the venv active:
    ./venv/bin/python -m pytest tests/
"""
import json
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from beckhoff_analyzer import AnalyzerConfig, analyze  # noqa: E402
import beckhoff_service  # noqa: E402

FIXTURES = os.path.join(os.path.dirname(__file__), "fixtures")
SAMPLE_LOG = os.path.join(FIXTURES, "sample_log.csv")
SAMPLE_LOG_RAW_COUNTS = os.path.join(FIXTURES, "sample_log_raw_counts.csv")
BAD_COLUMNS = os.path.join(FIXTURES, "bad_columns.csv")


def test_analyze_basic_properties():
    res = analyze(SAMPLE_LOG, AnalyzerConfig())
    assert res.meta["rows"] == 250
    assert res.meta["cycles_recorded"] == 5
    assert res.meta["torque_converted_to_Nm"] is True
    assert "Torque_Nm" in res.key_summary["Signal"].values
    assert len(res.charts()) == 4


def test_raw_counts_not_converted_without_k():
    # No torque_k given and the median is way outside the Nm range -> stays raw.
    res = analyze(SAMPLE_LOG_RAW_COUNTS, AnalyzerConfig())
    assert res.meta["torque_converted_to_Nm"] is False
    assert "Torque" in res.df.columns
    assert "Torque_Nm" not in res.df.columns


def test_missing_testtime_column_raises():
    with pytest.raises(ValueError):
        analyze(BAD_COLUMNS, AnalyzerConfig())


def test_test_name_and_product_name_are_cosmetic_only():
    cfg_a = AnalyzerConfig()
    cfg_b = AnalyzerConfig(test_name="My test", product_name="My product")
    res_a = analyze(SAMPLE_LOG, cfg_a)
    res_b = analyze(SAMPLE_LOG, cfg_b)
    # Labels must never affect the numbers.
    assert res_a.key_summary.equals(res_b.key_summary)
    assert res_a.meta["rows"] == res_b.meta["rows"]


def test_service_run_writes_expected_outputs(tmp_path):
    out_dir = str(tmp_path)
    result = beckhoff_service.run(SAMPLE_LOG, "Reverses test", "GC 350", out_dir)

    assert os.path.exists(os.path.join(out_dir, "report.xlsx"))
    assert os.path.exists(os.path.join(out_dir, "detail.xlsx"))
    for name in ("position_torque", "temperatures", "position_speed_acceleration", "motor_voltage_current"):
        assert os.path.exists(os.path.join(out_dir, f"{name}.png"))

    assert result["raw_counts_warning"] is False
    assert result["energy_final_wh"] is not None
    assert result["meta"]["rows"] == 250


def test_service_raw_counts_warning_flag(tmp_path):
    out_dir = str(tmp_path)
    result = beckhoff_service.run(SAMPLE_LOG_RAW_COUNTS, "Reverses test", "GC 350", out_dir)
    assert result["raw_counts_warning"] is True


def test_service_cli_reports_error_for_bad_file(tmp_path):
    out_dir = str(tmp_path)
    with pytest.raises(SystemExit) as exc:
        beckhoff_service.main([BAD_COLUMNS, "--test-name", "t", "--product-name", "p", "--out-dir", out_dir])
    assert exc.value.code == 1

    with open(os.path.join(out_dir, "result.json")) as f:
        result = json.load(f)
    assert "error" in result
