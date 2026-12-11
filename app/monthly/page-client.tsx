"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { formatCents } from "../../lib/finance";

type Transaction = {
  id: string;
  tipe: "Pemasukan" | "Pengeluaran";
  jumlah_sen: number;
  id_kategori: string;
  tanggal: string;
  deskripsi: string;
  dibuat_pada: string;
};

const CATEGORIES: Record<string, { label: string; type: "Pemasukan" | "Pengeluaran" }> = {
  penjualan: { label: "Penjualan", type: "Pemasukan" },
  modal: { label: "Modal", type: "Pemasukan" },
  lainnya_masuk: { label: "Pemasukan lainnya", type: "Pemasukan" },
  stok_barang: { label: "Stok barang", type: "Pengeluaran" },
  operasional: { label: "Operasional", type: "Pengeluaran" },
  gaji: { label: "Gaji", type: "Pengeluaran" },
  lainnya_keluar: { label: "Pengeluaran lainnya", type: "Pengeluaran" }
};

const dateFormatter = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric" });

function currentMonth() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 7);
}

export default function MonthlyClient() {
  const router = useRouter();
  const [accountName, setAccountName] = useState("Pengguna");
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [month, setMonth] = useState("");
  const [storageError, setStorageError] = useState("");

  useEffect(() => {
    setMonth(currentMonth());
    Promise.all([fetch("/api/auth/me"), fetch("/api/transactions")])
      .then(async ([sessionResponse, transactionsResponse]) => {
        const session = await sessionResponse.json();
        if (!session.user) return router.replace("/login");
        setAccountName(session.user.name || session.user.username);
        if (!transactionsResponse.ok) throw new Error("Data transaksi tidak dapat dibaca.");
        const data = await transactionsResponse.json();
        setTransactions(data.transactions);
      })
      .catch((error) => setStorageError(error instanceof Error ? error.message : "Data transaksi tidak dapat dibaca."));
  }, [router]);

  const selected = useMemo(() => transactions.filter((item) => item.tanggal.startsWith(month)), [transactions, month]);
  const income = selected.reduce((sum, item) => sum + (item.tipe === "Pemasukan" ? BigInt(item.jumlah_sen) : BigInt(0)), BigInt(0));
  const expense = selected.reduce((sum, item) => sum + (item.tipe === "Pengeluaran" ? BigInt(item.jumlah_sen) : BigInt(0)), BigInt(0));
  const net = income - expense;
  const monthLabel = month
    ? new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric" }).format(new Date(`${month}-01T00:00:00Z`))
    : "";

  async function logoutAll() {
    const response = await fetch("/api/auth/logout-all", { method: "POST" });
    if (response.ok) router.push("/login");
    else setStorageError("Tidak dapat mengeluarkan semua perangkat. Coba lagi.");
  }

  const groups = useMemo(() => {
    const totals = new Map<string, { type: "Pemasukan" | "Pengeluaran"; category: string; count: number; total: bigint }>();
    for (const item of selected) {
      const key = `${item.tipe}:${item.id_kategori}`;
      const group = totals.get(key) || { type: item.tipe, category: CATEGORIES[item.id_kategori].label, count: 0, total: BigInt(0) };
      group.count += 1;
      group.total += BigInt(item.jumlah_sen);
      totals.set(key, group);
    }
    return [...totals.values()].sort((a, b) => a.total === b.total ? 0 : a.total > b.total ? -1 : 1);
  }, [selected]);

  const ordered = useMemo(() =>
    selected.slice().sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.dibuat_pada.localeCompare(a.dibuat_pada)),
  [selected]);

  return (
    <div className="page-shell">
      <header className="topbar">
        <a className="brand" href="/"><span className="brand-mark">⌂</span><span className="brand-copy"><strong>rekapan<span>toko</span></strong><small>Rekapan keuangan sederhana</small></span></a>
        <div className="monthly-header-actions"><a className="monthly-nav-link dashboard-link" href="/">← Kembali ke dashboard</a><div className="account-menu"><span className="account-name">{accountName}</span><button className="logout-button" type="button" onClick={logoutAll}>Keluar semua perangkat</button><button className="logout-button" type="button" onClick={async () => { await fetch("/api/auth/logout", { method: "POST" }); router.push("/login"); }}>Keluar</button></div></div>
      </header>
      <main>
        <section className="monthly-intro"><p className="eyebrow">LAPORAN KEUANGAN</p><h1>Rekapan <span>bulanan.</span></h1><p className="welcome-subtitle">Lihat pemasukan, pengeluaran, dan rincian transaksi pada bulan pilihanmu.</p></section>
        {storageError && <div id="monthly-storage-error" className="storage-error">{storageError}</div>}
        <section className="panel period-panel"><div><p className="eyebrow">PERIODE REKAPAN</p><h2>Ringkasan {monthLabel}</h2></div><label className="month-picker"><span>Pilih bulan</span><input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label></section>
        <section className="summary-grid report-summary">
          <article className={`summary-card balance-card report-net ${net < BigInt(0) ? "negative" : ""}`}><div className="summary-top"><span className="summary-label">Selisih bulan terpilih</span><span className="summary-icon balance-icon">↗</span></div><p className="summary-amount">{formatCents(net)}</p><p className="summary-note">Pemasukan dikurangi pengeluaran</p></article>
          <article className="summary-card"><div className="summary-top"><span className="summary-label">Pemasukan</span><span className="summary-icon income-icon">↓</span></div><p className="summary-amount income-text">{formatCents(income)}</p><p className="summary-note">Total uang masuk pada bulan terpilih</p></article>
          <article className="summary-card"><div className="summary-top"><span className="summary-label">Pengeluaran</span><span className="summary-icon expense-icon">↑</span></div><p className="summary-amount expense-text">{formatCents(expense)}</p><p className="summary-note">Total uang keluar pada bulan terpilih</p></article>
        </section>
        <section className="report-grid">
          <article className="panel report-panel"><div className="report-heading"><div><p className="eyebrow">RINCIAN</p><h2>Ringkasan kategori</h2></div><span className="count-badge">{groups.length} kategori</span></div><div className="category-table-wrap"><table className="category-table"><thead><tr><th>Kategori</th><th>Tipe</th><th>Transaksi</th><th>Total</th></tr></thead><tbody>{groups.map((group) => <tr key={`${group.type}:${group.category}`}><td>{group.category}</td><td><span className={`category-type ${group.type === "Pemasukan" ? "income" : "expense"}`}>{group.type}</span></td><td>{group.count}</td><td>{formatCents(group.total)}</td></tr>)}</tbody></table></div>{groups.length === 0 && <p className="report-empty">Belum ada transaksi pada periode yang dipilih.</p>}</article>
          <article className="panel report-panel"><div className="report-heading"><div><p className="eyebrow">AKTIVITAS</p><h2>Transaksi bulan terpilih</h2></div><span className="count-badge">{selected.length}</span></div><div className="report-transactions">{ordered.map((item) => { const incomeItem = item.tipe === "Pemasukan"; return <article className="report-transaction" key={item.id}><div className="report-transaction-main"><span className={`report-transaction-symbol ${incomeItem ? "income" : "expense"}`}>{incomeItem ? "↙" : "↗"}</span><div className="report-transaction-copy"><p className="report-transaction-title">{item.deskripsi || CATEGORIES[item.id_kategori].label}</p><p className="report-transaction-meta">{dateFormatter.format(new Date(`${item.tanggal}T00:00:00`))} · {CATEGORIES[item.id_kategori].label}</p></div></div><strong className={`report-transaction-amount ${incomeItem ? "income" : "expense"}`}>{incomeItem ? "+" : "−"} {formatCents(item.jumlah_sen)}</strong></article>; })}</div>{ordered.length === 0 && <p className="report-empty">Rekapan transaksi untuk periode ini akan tampil di sini.</p>}</article>
        </section>
      </main>
      <footer className="page-footer"><span>Rekapan Toko</span><span>Rekapan dihitung dari database aplikasi.</span></footer>
    </div>
  );
}
