import assert from "node:assert/strict";
import test from "node:test";
import PizZip from "pizzip";
import { buildRancanganTemplateWorkbook, normalizeRancanganImportRow } from "../lib/rancangan-import";
import { parsePerluPpd, planPpdSync } from "../lib/takwim-ppd-plan";

test("planPpdSync creates a pergerakan when Perlu PPD is ticked and none is linked", () => {
  assert.equal(planPpdSync({ perluPpd: true, wasPerluPpd: false, existing: null }), "insert");
});

test("planPpdSync updates the linked pergerakan when the activity is edited", () => {
  assert.equal(
    planPpdSync({ perluPpd: true, wasPerluPpd: true, existing: { id: 1, aktif: true } }),
    "update",
  );
});

test("planPpdSync does not resurrect a pergerakan Tuan PPD deleted (opted out)", () => {
  assert.equal(
    planPpdSync({ perluPpd: true, wasPerluPpd: true, existing: { id: 1, aktif: false } }),
    "none",
  );
});

test("planPpdSync reactivates only when Perlu PPD is ticked again", () => {
  assert.equal(
    planPpdSync({ perluPpd: true, wasPerluPpd: false, existing: { id: 1, aktif: false } }),
    "reactivate",
  );
});

test("planPpdSync cancels the linked pergerakan when Perlu PPD is unticked", () => {
  assert.equal(
    planPpdSync({ perluPpd: false, wasPerluPpd: true, existing: { id: 1, aktif: true } }),
    "cancel",
  );
  assert.equal(
    planPpdSync({ perluPpd: false, wasPerluPpd: true, existing: { id: 1, aktif: false } }),
    "none",
  );
  assert.equal(planPpdSync({ perluPpd: false, wasPerluPpd: false, existing: null }), "none");
});

test("parsePerluPpd accepts Ya/Tidak variants and rejects unknown values", () => {
  assert.equal(parsePerluPpd(""), false);
  assert.equal(parsePerluPpd("Tidak"), false);
  assert.equal(parsePerluPpd(" ya "), true);
  assert.equal(parsePerluPpd("Y"), true);
  assert.equal(parsePerluPpd("mungkin"), null);
});

const baseRow = {
  Aktiviti: "Majlis Perasmian",
  "Tarikh Mula": "2026-06-14",
  "Tarikh Tamat": "2026-06-14",
  Sektor: "USTP",
};

test("normalizeRancanganImportRow reads the Perlu PPD column", () => {
  const yes = normalizeRancanganImportRow({ ...baseRow, "Perlu PPD": "Ya" });
  assert.equal(yes.ok && yes.data.perluPpd, true);
  const none = normalizeRancanganImportRow(baseRow);
  assert.equal(none.ok && none.data.perluPpd, false);
  const bad = normalizeRancanganImportRow({ ...baseRow, "Perlu PPD": "mungkin" });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.error, /Perlu PPD/);
});

test("rancangan template has a Perlu PPD column with a Ya/Tidak dropdown", () => {
  const workbook = buildRancanganTemplateWorkbook([{ code: "USTP", name: "USTP" }]);
  const zip = new PizZip(workbook);
  const sheetXml = zip.file("xl/worksheets/sheet1.xml")?.asText() ?? "";
  assert.match(sheetXml, /<c r="I1"[^>]*>[\s\S]*<t>Perlu PPD<\/t>/);
  assert.match(sheetXml, /<dataValidation type="list"[^>]*sqref="I2:I1000">/);
  assert.match(sheetXml, /Ya,Tidak/);
});
