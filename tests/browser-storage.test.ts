import assert from "node:assert/strict";
import test from "node:test";
import {
  createBackup,
  loadTransactions,
  parseBackup,
  saveTransactions,
  type Transaction
} from "../lib/browser-storage.ts";

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length() {
    return this.values.size;
  }

  clear() {
    this.values.clear();
  }

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  key(index: number) {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  setItem(key: string, value: string) {
    this.values.set(key, String(value));
  }
}

const transaction: Transaction = {
  id: "local-transaction-1",
  tipe: "Pemasukan",
  jumlah_sen: 12_500,
  id_kategori: "penjualan",
  tanggal: "2026-12-10",
  deskripsi: "Kas harian",
  dibuat_pada: "2026-12-10T12:00:00.000Z"
};

test("saves and reloads validated browser transactions", () => {
  const storage = new MemoryStorage();
  saveTransactions(storage, [transaction]);
  assert.deepEqual(loadTransactions(storage), [transaction]);
});

test("migrates valid transactions from the legacy browser key", () => {
  const storage = new MemoryStorage();
  storage.setItem("rekapanToko_transaksi", JSON.stringify([{
    ...transaction,
    jumlah_sen: undefined,
    jumlah: "125.00"
  }]));
  assert.deepEqual(loadTransactions(storage), [transaction]);
  assert.equal(storage.getItem("rekapanToko_transaksi"), null);
});

test("round-trips versioned JSON backups and accepts legacy transaction arrays", () => {
  const backup = createBackup([transaction], "2026-12-11T00:00:00.000Z");
  assert.deepEqual(parseBackup(JSON.stringify(backup)), [transaction]);
  assert.deepEqual(parseBackup(JSON.stringify([{ ...transaction, jumlah_sen: undefined, jumlah: "125.00" }])), [transaction]);
});

test("rejects malformed, duplicate, and unsupported backup data", () => {
  assert.throws(() => parseBackup("{"), /bukan JSON yang valid/);
  assert.throws(() => parseBackup(JSON.stringify({ format: "other", version: 2, transactions: [] })), /tidak didukung/);
  assert.throws(() => parseBackup(JSON.stringify([transaction, transaction])), /duplikat/);
});
