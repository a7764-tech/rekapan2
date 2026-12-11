import assert from "node:assert/strict";
import test from "node:test";
import { centsToDecimalString, escapeCsv, formatCents, isValidDate, rupiahToCents } from "../lib/finance.ts";
import { readJsonBody } from "../lib/server/request-body.ts";

test("validates real calendar dates", () => {
  assert.equal(isValidDate("2026-02-28"), true);
  assert.equal(isValidDate("2026-02-29"), false);
  assert.equal(isValidDate("2026-13-01"), false);
});

test("converts rupiah to integer cents and back", () => {
  assert.equal(rupiahToCents(1234.56), 123456);
  assert.equal(rupiahToCents("0.1"), 10);
  assert.equal(rupiahToCents("0.2"), 20);
  assert.equal(BigInt(rupiahToCents("0.1")!) + BigInt(rupiahToCents("0.2")!), BigInt(30));
  assert.equal(rupiahToCents("0.001"), null);
  assert.equal(centsToDecimalString(123456), "1234.56");
  assert.equal(formatCents(30), "Rp 0,30");
  assert.equal(formatCents(-30), "-Rp 0,30");
  assert.equal(rupiahToCents(0), null);
  assert.equal(rupiahToCents(-10), null);
});

test("escapes CSV formula values", () => {
  assert.equal(escapeCsv("Penjualan"), '"Penjualan"');
  assert.equal(escapeCsv("=HYPERLINK(\"https://x\")"), '"\'=HYPERLINK(""https://x"")"');
  assert.equal(escapeCsv('Nama "toko"'), '"Nama ""toko"""');
});

test("reads JSON bodies within a byte limit", async () => {
  const valid = await readJsonBody(new Request("http://localhost", { method: "POST", body: '{"transactions":[]}' }), 32);
  assert.deepEqual(valid, { ok: true, value: { transactions: [] } });

  const oversized = await readJsonBody(new Request("http://localhost", { method: "POST", body: '{"transactions":[1,2,3]}' }), 8);
  assert.equal(oversized.ok, false);
  if (!oversized.ok) assert.equal(oversized.status, 413);

  const malformed = await readJsonBody(new Request("http://localhost", { method: "POST", body: "{" }), 8);
  assert.equal(malformed.ok, false);
  if (!malformed.ok) assert.equal(malformed.status, 400);
});
