import assert from "node:assert/strict";
import test from "node:test";
import { centsToDecimalString, escapeCsv, formatCents, isValidDate, rupiahToCents } from "../lib/finance.ts";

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
