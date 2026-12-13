"""Glue between the demo page and the library. Runs in the browser under Pyodide."""
from __future__ import annotations

import io
import json
import tempfile
from decimal import Decimal
from pathlib import Path

from mpesa_recon import MatchStatus, read_expected, read_statement, reconcile
from mpesa_recon.report import write_reports


def _money(value: Decimal) -> str:
    return f"{value:.2f}"


def run(statement_text: str, expected_text: str, max_edit: int = 1) -> str:
    """Reconcile two CSV texts and return the result as a JSON string.

    On bad input returns {"error": "..."} instead of raising, so the page can show it.
    """
    try:
        payments, skipped = read_statement(io.StringIO(statement_text))
        expected = read_expected(io.StringIO(expected_text))
    except ValueError as exc:
        return json.dumps({"error": str(exc)})
    if not expected:
        return json.dumps({"error": "The expected list has a header but no rows with a reference."})

    result = reconcile(payments, expected, skipped=skipped, max_edit=max_edit)
    names = {e.ref: e.name for e in expected}

    def total(status: MatchStatus) -> str:
        return _money(sum((m.payment.amount for m in result.by_status(status)), Decimal("0")))

    with tempfile.TemporaryDirectory() as tmp:
        files = {p.name: p.read_text(encoding="utf-8") for p in write_reports(result, Path(tmp))}

    return json.dumps({
        "summary": {
            status.value: {"count": len(result.by_status(status)), "total": total(status)}
            for status in MatchStatus
        } | {
            "duplicates": {"count": len(result.duplicates)},
            "skipped": {"count": result.skipped},
        },
        "matches": [
            {
                "receipt": m.payment.receipt,
                "time": m.payment.time.isoformat(sep=" ") if m.payment.time else "",
                "amount": _money(m.payment.amount),
                "account_ref": m.payment.account_ref,
                "payer_name": m.payment.payer_name,
                "payer_phone": m.payment.payer_phone,
                "status": m.status.value,
                "ref": m.expected_ref or "",
                "name": names.get(m.expected_ref, "") if m.expected_ref else "",
                "reason": m.reason,
                "candidates": [{"ref": c, "name": names.get(c, "")} for c in m.candidates],
            }
            for m in result.matches
        ],
        "duplicates": [
            {"receipt": p.receipt, "amount": _money(p.amount), "account_ref": p.account_ref,
             "payer_name": p.payer_name}
            for p in result.duplicates
        ],
        "balances": [
            {"ref": b.ref, "name": b.name, "amount_due": _money(b.amount_due), "paid": _money(b.paid),
             "remaining": _money(b.remaining), "pending_review": _money(b.pending_review), "state": b.state}
            for b in result.balances
        ],
        "files": files,
    })
