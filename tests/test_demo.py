"""The demo page's sample data must keep showing every kind of result."""
import json
import sys
from pathlib import Path

import pytest

DEMO = Path(__file__).resolve().parent.parent / "demo"
sys.path.insert(0, str(DEMO))

import recon_demo  # noqa: E402


def _run_sample(max_edit=1):
    statement = (DEMO / "sample" / "statement.csv").read_text(encoding="utf-8")
    expected = (DEMO / "sample" / "expected.csv").read_text(encoding="utf-8")
    return json.loads(recon_demo.run(statement, expected, max_edit))


def test_sample_shows_every_outcome():
    out = _run_sample()
    got = {m["receipt"]: (m["status"], m["ref"], [c["ref"] for c in m["candidates"]]) for m in out["matches"]}
    assert got == {
        "SMP0000001": ("matched", "9101", []),
        "SMP0000002": ("matched", "9102", []),
        "SMP0000003": ("matched", "9105", []),
        "SMP0000004": ("probable", "9103", []),
        "SMP0000005": ("probable", "9106", []),
        "SMP0000006": ("probable", "9110", []),
        "SMP0000007": ("probable", "9104", []),
        "SMP0000008": ("unmatched", "", ["9107", "9108"]),
        "SMP0000009": ("unmatched", "", ["9101", "9110"]),
        "SMP0000010": ("unmatched", "", []),
        "SMP0000011": ("matched", "9108", []),
        "SMP0000012": ("matched", "9105", []),
    }
    assert [d["receipt"] for d in out["duplicates"]] == ["SMP0000001", "SMP0000002"]
    assert out["summary"]["skipped"]["count"] == 2
    assert out["summary"]["matched"] == {"count": 5, "total": "78000.00"}
    assert out["summary"]["probable"] == {"count": 4, "total": "64500.00"}
    assert out["summary"]["unmatched"] == {"count": 3, "total": "25500.00"}


def test_sample_reasons_name_the_typo():
    by_receipt = {m["receipt"]: m for m in _run_sample()["matches"]}
    assert by_receipt["SMP0000004"]["reason"] == "typed '9013', closest is '9103' (two characters swapped)"
    assert by_receipt["SMP0000005"]["reason"] == "typed '91066', closest is '9106' (one extra character)"


def test_typo_tolerance_zero_sends_typos_to_review():
    by_receipt = {m["receipt"]: m for m in _run_sample(max_edit=0)["matches"]}
    assert by_receipt["SMP0000004"]["status"] == "unmatched"
    assert by_receipt["SMP0000005"]["status"] == "probable"  # payer name still fits 9106
    assert by_receipt["SMP0000005"]["reason"] == "payer name 'JUMA EMBER' fits"


def test_balances_count_only_confirmed_payments():
    balances = {b["ref"]: b for b in _run_sample()["balances"]}
    assert balances["9105"] == {"ref": "9105", "name": "Baraka Quartz", "amount_due": "30000.00",
                                "paid": "30000.00", "remaining": "0.00", "pending_review": "0.00",
                                "state": "paid"}
    assert balances["9103"]["paid"] == "0.00"
    assert balances["9103"]["pending_review"] == "15000.00"


def test_downloads_are_the_cli_report_files():
    files = _run_sample()["files"]
    assert sorted(files) == ["balances.csv", "duplicates.csv", "payments.csv", "review.csv"]
    assert files["review.csv"].splitlines()[0] == (
        "receipt,amount,account_ref,payer_name,status,suggested_ref,reason,candidates")
    assert len(files["review.csv"].splitlines()) == 1 + 7


@pytest.mark.parametrize("statement,expected,message", [
    ("hello,world\n1,2\n", "ref\n1\n", "Could not find a header row"),
    ("Receipt No.,Paid In\nX1,100\n", "name\nA\n", "Could not find a header row"),
    ("Receipt No.,Paid In\nX1,100\n", "ref,name\n", "no rows with a reference"),
])
def test_bad_input_returns_an_error_not_a_crash(statement, expected, message):
    out = json.loads(recon_demo.run(statement, expected))
    assert message in out["error"]


def test_sample_holds_no_dialable_kenyan_number():
    import re
    for name in ("statement.csv", "expected.csv"):
        text = (DEMO / "sample" / name).read_text(encoding="utf-8")
        for number in re.findall(r"\b(?:254|0)[\d*]{8,10}\b", text):
            assert number.startswith(("2540", "0000")), f"{name}: {number} looks like a real number"
