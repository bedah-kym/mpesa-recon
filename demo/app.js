// Runs the mpesa-recon Python library in the browser with Pyodide.
// Uploaded files are read locally and never sent anywhere.
"use strict";

const LIB_DIR = "../src/mpesa_recon/";
const LIB_FILES = ["__init__.py", "matcher.py", "models.py", "parsers.py", "report.py"];
const MAX_BYTES = 5 * 1024 * 1024;

const $ = (id) => document.getElementById(id);
const statusEl = $("status");
let runPy = null;

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", isError);
}

function setBusy(busy) {
  $("run-sample").disabled = busy || !runPy;
  $("run-upload").disabled = busy || !runPy;
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not load ${url} (${res.status})`);
  return res.text();
}

async function boot() {
  try {
    const pyodide = await loadPyodide();
    const dir = "/home/pyodide/mpesa_recon";
    pyodide.FS.mkdirTree(dir);
    const sources = await Promise.all(LIB_FILES.map((f) => fetchText(LIB_DIR + f)));
    LIB_FILES.forEach((f, i) => pyodide.FS.writeFile(`${dir}/${f}`, sources[i]));
    pyodide.FS.writeFile("/home/pyodide/recon_demo.py", await fetchText("recon_demo.py"));
    const run = pyodide.pyimport("recon_demo").run;
    runPy = (statement, expected, maxEdit) => JSON.parse(run(statement, expected, maxEdit));
    setStatus("Ready. Run the sample or choose your own files.");
  } catch (err) {
    setStatus(`Could not start Python in this browser: ${err.message}`, true);
  }
  setBusy(false);
}

// ---- rendering (textContent only: file contents are untrusted) -------------

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const kes = (s) => Number(s).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function who(ref, name) {
  const td = el("td", null, "who");
  td.append(el("strong", ref));
  if (name) td.append(el("small", name));
  return td;
}

function payer(m) {
  const td = el("td", null, "who");
  td.append(document.createTextNode(m.payer_name || "—"));
  if (m.payer_phone) td.append(el("small", m.payer_phone));
  return td;
}

function badge(text, kind) {
  const td = el("td");
  td.append(el("span", text, `badge ${kind}`));
  return td;
}

function fill(tableId, rows, emptyText, cols) {
  const body = document.querySelector(`#${tableId} tbody`);
  body.replaceChildren();
  if (!rows.length) {
    const tr = el("tr");
    const td = el("td", emptyText, "empty");
    td.colSpan = cols;
    tr.append(td);
    body.append(tr);
    return;
  }
  rows.forEach((cells) => {
    const tr = el("tr");
    tr.append(...cells);
    body.append(tr);
  });
}

function suggestion(m) {
  if (m.ref) return who(m.ref, m.name);
  const td = el("td", null, "who");
  if (!m.candidates.length) {
    td.append(el("span", "no candidate", "badge muted"));
    return td;
  }
  td.append(document.createTextNode("one of:"));
  m.candidates.forEach((c) => td.append(el("small", c.name ? `${c.ref} · ${c.name}` : c.ref)));
  return td;
}

function render(out) {
  const s = out.summary;
  $("n-matched").textContent = s.matched.count;
  $("t-matched").textContent = `KES ${kes(s.matched.total)}`;
  $("n-review").textContent = s.probable.count + s.unmatched.count;
  $("t-review").textContent = `KES ${kes(Number(s.probable.total) + Number(s.unmatched.total))}`;
  $("n-dup").textContent = s.duplicates.count;
  $("n-skipped").textContent = s.skipped.count;

  const review = out.matches.filter((m) => m.status !== "matched");
  review.sort((a, b) => (a.status === b.status ? 0 : a.status === "probable" ? -1 : 1));
  fill("review-table", review.map((m) => [
    el("td", m.receipt, "mono"), el("td", kes(m.amount), "num"), el("td", m.account_ref || "—", "mono"),
    payer(m), badge(m.status, m.status === "probable" ? "warn" : "bad"), suggestion(m), el("td", m.reason, "why"),
  ]), "Nothing to review. Every payment matched.", 7);

  fill("matched-table", out.matches.filter((m) => m.status === "matched").map((m) => [
    el("td", m.receipt, "mono"), el("td", m.time.slice(0, 10) || "—", "mono"), el("td", kes(m.amount), "num"),
    el("td", m.account_ref || "—", "mono"), payer(m), who(m.ref, m.name), el("td", m.reason, "why"),
  ]), "No payment matched with certainty.", 7);

  fill("dup-table", out.duplicates.map((d) => [
    el("td", d.receipt, "mono"), el("td", kes(d.amount), "num"), el("td", d.account_ref || "—", "mono"),
    el("td", d.payer_name || "—"),
  ]), "No duplicate receipts.", 4);

  const stateKind = { paid: "ok", partial: "warn", unpaid: "bad", overpaid: "dup" };
  fill("bal-table", out.balances.map((b) => [
    el("td", b.ref, "mono"), el("td", b.name || "—"), el("td", kes(b.amount_due), "num"), el("td", kes(b.paid), "num"),
    el("td", kes(b.remaining), "num"), el("td", Number(b.pending_review) ? kes(b.pending_review) : "—", "num"),
    badge(b.state, stateKind[b.state] || "muted"),
  ]), "No one in the expected list.", 7);

  const downloads = $("downloads");
  downloads.querySelectorAll("a").forEach((a) => URL.revokeObjectURL(a.href));
  downloads.replaceChildren();
  Object.entries(out.files).forEach(([name, text]) => {
    const a = el("a", name);
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
    a.download = name;
    downloads.append(a);
  });

  $("results").hidden = false;
}

function reconcile(statement, expected, maxEdit, label) {
  setBusy(true);
  try {
    const out = runPy(statement, expected, maxEdit);
    if (out.error) {
      $("results").hidden = true;
      setStatus(`Could not read the files: ${out.error}`, true);
      return;
    }
    render(out);
    setStatus(`Done: ${label}.`);
    $("review-h").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    $("results").hidden = true;
    setStatus("Something went wrong while matching. Check that both files are CSV exports.", true);
    console.error(err);
  } finally {
    setBusy(false);
  }
}

async function readFile(input, what) {
  const file = input.files[0];
  if (!file) throw new Error(`Choose the ${what} file.`);
  if (file.size > MAX_BYTES) throw new Error(`The ${what} file is over 5 MB. Use a shorter date range.`);
  return file.text();
}

$("run-sample").addEventListener("click", async () => {
  setBusy(true);
  try {
    const [statement, expected] = await Promise.all([fetchText("sample/statement.csv"), fetchText("sample/expected.csv")]);
    reconcile(statement, expected, 1, "synthetic sample");
  } catch (err) {
    setStatus(err.message, true);
    setBusy(false);
  }
});

$("upload-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  setBusy(true);
  try {
    const statement = await readFile($("statement-file"), "statement");
    const expected = await readFile($("expected-file"), "expected list");
    reconcile(statement, expected, Number($("max-edit").value), "your files (nothing was uploaded)");
  } catch (err) {
    setStatus(err.message, true);
    setBusy(false);
  }
});

window.addEventListener("DOMContentLoaded", boot);
