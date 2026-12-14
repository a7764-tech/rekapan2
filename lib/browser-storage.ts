import { CATEGORIES, isValidDate, rupiahToCents, type TransactionType } from "./finance.ts";

export type Transaction = {
  id: string;
  tipe: TransactionType;
  jumlah_sen: number;
  id_kategori: string;
  tanggal: string;
  deskripsi: string;
  dibuat_pada: string;
};

export const TRANSACTIONS_STORAGE_KEY = "rekapanToko_localTransactions:v1";
const LEGACY_STORAGE_KEY = "rekapanToko_transaksi";
const MAX_TRANSACTIONS = 10_000;
const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeTransaction(value: unknown, index: number, allowDecimalAmount: boolean): Transaction {
  if (!isRecord(value)) throw new Error(`Transaksi ke-${index + 1} tidak valid.`);
  const type = value.tipe;
  const categoryId = value.id_kategori;
  const date = value.tanggal;
  const cents = typeof value.jumlah_sen === "number" &&
      Number.isSafeInteger(value.jumlah_sen) && value.jumlah_sen > 0
    ? value.jumlah_sen
    : allowDecimalAmount
      ? rupiahToCents(value.jumlah)
      : null;

  if (
    (type !== "Pemasukan" && type !== "Pengeluaran") ||
    cents === null ||
    typeof categoryId !== "string" ||
    !CATEGORIES[type].some((category) => category.id === categoryId) ||
    !isValidDate(date)
  ) {
    throw new Error(`Transaksi ke-${index + 1} tidak valid.`);
  }

  const id = typeof value.id === "string" && value.id.length > 0 && value.id.length <= 128
    ? value.id
    : crypto.randomUUID();
  const createdAt = typeof value.dibuat_pada === "string" && !Number.isNaN(Date.parse(value.dibuat_pada))
    ? value.dibuat_pada
    : new Date(`${date}T00:00:00.000Z`).toISOString();

  return {
    id,
    tipe: type,
    jumlah_sen: cents,
    id_kategori: categoryId,
    tanggal: date,
    deskripsi: typeof value.deskripsi === "string" ? value.deskripsi.slice(0, 160) : "",
    dibuat_pada: createdAt
  };
}

function normalizeTransactions(value: unknown, allowDecimalAmount: boolean): Transaction[] {
  if (!Array.isArray(value)) throw new Error("Format daftar transaksi tidak valid.");
  if (value.length > MAX_TRANSACTIONS) {
    throw new Error(`Maksimal ${MAX_TRANSACTIONS} transaksi.`);
  }
  const ids = new Set<string>();
  return value.map((item, index) => {
    const transaction = normalizeTransaction(item, index, allowDecimalAmount);
    if (ids.has(transaction.id)) throw new Error(`ID transaksi duplikat pada transaksi ke-${index + 1}.`);
    ids.add(transaction.id);
    return transaction;
  });
}

function parseJson(text: string, message: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(message);
  }
}

export function loadTransactions(storage: Storage): Transaction[] {
  const stored = storage.getItem(TRANSACTIONS_STORAGE_KEY);
  if (stored !== null) {
    const parsed = parseJson(stored, "Data transaksi lokal rusak. Pulihkan dari Backup JSON.");
    return normalizeTransactions(parsed, false);
  }

  const legacy = storage.getItem(LEGACY_STORAGE_KEY);
  if (legacy === null) return [];
  const parsed = parseJson(legacy, "Data transaksi lama tidak dapat dibaca. Pulihkan dari Backup JSON.");
  const transactions = normalizeTransactions(parsed, true);
  saveTransactions(storage, transactions);
  storage.removeItem(LEGACY_STORAGE_KEY);
  return transactions;
}

export function saveTransactions(storage: Storage, transactions: Transaction[]) {
  const validated = normalizeTransactions(transactions, false);
  try {
    storage.setItem(TRANSACTIONS_STORAGE_KEY, JSON.stringify(validated));
  } catch {
    throw new Error("Penyimpanan browser penuh atau tidak tersedia. Unduh Backup JSON untuk menjaga data.");
  }
}

export function createBackup(transactions: Transaction[], exportedAt = new Date().toISOString()) {
  return {
    format: "rekapan-toko-backup",
    version: 2,
    exportedAt,
    transactions: normalizeTransactions(transactions, false)
  };
}

export function parseBackup(text: string): Transaction[] {
  if (new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES) {
    throw new Error("File backup melebihi batas 5 MB.");
  }
  const parsed = parseJson(text, "File backup bukan JSON yang valid.");
  if (Array.isArray(parsed)) return normalizeTransactions(parsed, true);
  if (
    !isRecord(parsed) ||
    parsed.format !== "rekapan-toko-backup" ||
    (parsed.version !== 1 && parsed.version !== 2)
  ) {
    throw new Error("Format atau versi file backup tidak didukung.");
  }
  return normalizeTransactions(parsed.transactions, parsed.version === 1);
}
