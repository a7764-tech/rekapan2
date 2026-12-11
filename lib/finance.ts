export type TransactionType = "Pemasukan" | "Pengeluaran";

export const CATEGORIES: Record<TransactionType, { id: string; label: string }[]> = {
  Pemasukan: [
    { id: "penjualan", label: "Penjualan" },
    { id: "modal", label: "Modal" },
    { id: "lainnya_masuk", label: "Pemasukan lainnya" }
  ],
  Pengeluaran: [
    { id: "stok_barang", label: "Stok barang" },
    { id: "operasional", label: "Operasional" },
    { id: "gaji", label: "Gaji" },
    { id: "lainnya_keluar", label: "Pengeluaran lainnya" }
  ]
};

export function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function rupiahToCents(value: unknown): number | null {
  if (typeof value === "string") {
    const match = value.trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
    if (!match) return null;
    const cents = BigInt(match[1]) * BigInt(100) + BigInt((match[2] || "").padEnd(2, "0") || "0");
    if (cents <= BigInt(0) || cents > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(cents);
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

export function formatCents(cents: number | bigint): string {
  const value = typeof cents === "bigint" ? cents : BigInt(cents);
  const sign = value < BigInt(0) ? BigInt(-1) : BigInt(1);
  const absolute = value < BigInt(0) ? -value : value;
  const rupiah = sign * (absolute / BigInt(100));
  const remainder = (absolute % BigInt(100)).toString().padStart(2, "0");
  let whole = new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  }).format(rupiah).replace(/\u00a0/g, " ");
  if (value < BigInt(0) && rupiah === BigInt(0)) whole = `-${whole}`;
  return absolute % BigInt(100) === BigInt(0) ? whole : `${whole},${remainder}`;
}

export function centsToDecimalString(cents: number): string {
  const value = BigInt(cents);
  const sign = value < BigInt(0) ? "-" : "";
  const absolute = value < BigInt(0) ? -value : value;
  return `${sign}${absolute / BigInt(100)}.${(absolute % BigInt(100)).toString().padStart(2, "0")}`;
}

export function escapeCsv(value: unknown): string {
  let text = String(value);
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function categoryLabel(id: string): string {
  for (const categories of Object.values(CATEGORIES)) {
    const category = categories.find((item) => item.id === id);
    if (category) return category.label;
  }
  return id;
}

export function passwordStrength(password: string): number {
  let score = 0;
  if (password.length >= 8) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;
  return score;
}
