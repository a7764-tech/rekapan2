"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { centsToDecimalString, escapeCsv, formatCents, rupiahToCents } from "../lib/finance";
import {
  createBackup,
  loadTransactions,
  parseBackup,
  saveTransactions,
  TRANSACTIONS_STORAGE_KEY,
  type Transaction
} from "../lib/browser-storage";

const CATEGORIES = {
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

const dateFormatter = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric" });

function localDateValue(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function categoryLabel(id: string) {
  for (const categories of Object.values(CATEGORIES)) {
    const category = categories.find((item) => item.id === id);
    if (category) return category.label;
  }
  return id;
}

export default function DashboardClient() {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [storageError, setStorageError] = useState("");
  const [toast, setToast] = useState("");
  const [todayLabel, setTodayLabel] = useState("");
  const [type, setType] = useState<"Pemasukan" | "Pengeluaran">("Pemasukan");
  const [category, setCategory] = useState("");
  const [transactionDate, setTransactionDate] = useState("");
  const [errors, setErrors] = useState<{ amount?: string; category?: string; date?: string }>({});
  const [monthlyPeriod, setMonthlyPeriod] = useState("");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [monthFilter, setMonthFilter] = useState("");

  useEffect(() => {
    const now = new Date();
    const today = localDateValue();
    setTodayLabel(new Intl.DateTimeFormat("id-ID", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    }).format(now));
    setTransactionDate(today);
    setMonthlyPeriod(localDateValue().slice(0, 7));
    try {
      setTransactions(loadTransactions(window.localStorage));
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : "Data transaksi browser tidak dapat dibaca.");
    }

    function synchronizeStorage(event: StorageEvent) {
      if (event.key !== TRANSACTIONS_STORAGE_KEY && event.key !== null) return;
      try {
        setTransactions(loadTransactions(window.localStorage));
        setStorageError("");
      } catch (error) {
        setStorageError(error instanceof Error ? error.message : "Data transaksi browser tidak dapat dibaca.");
      }
    }

    window.addEventListener("storage", synchronizeStorage);
    return () => window.removeEventListener("storage", synchronizeStorage);
  }, []);

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2800);
  }

  const income = transactions.reduce((sum, item) => sum + (item.tipe === "Pemasukan" ? BigInt(item.jumlah_sen) : BigInt(0)), BigInt(0));
  const expense = transactions.reduce((sum, item) => sum + (item.tipe === "Pengeluaran" ? BigInt(item.jumlah_sen) : BigInt(0)), BigInt(0));

  const monthlyItems = useMemo(
    () => transactions.filter((item) => !monthlyPeriod || item.tanggal.startsWith(monthlyPeriod)),
    [transactions, monthlyPeriod]
  );
  const monthlyIncome = monthlyItems.reduce((sum, item) => sum + (item.tipe === "Pemasukan" ? BigInt(item.jumlah_sen) : BigInt(0)), BigInt(0));
  const monthlyExpense = monthlyItems.reduce((sum, item) => sum + (item.tipe === "Pengeluaran" ? BigInt(item.jumlah_sen) : BigInt(0)), BigInt(0));
  const monthlyLabel = monthlyPeriod
    ? new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric" }).format(new Date(`${monthlyPeriod}-01T00:00:00Z`))
    : "";

  const visibleTransactions = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("id-ID");
    return transactions
      .filter((item) => !typeFilter || item.tipe === typeFilter)
      .filter((item) => !monthFilter || item.tanggal.startsWith(monthFilter))
      .filter((item) => !query || item.deskripsi.toLocaleLowerCase("id-ID").includes(query) || categoryLabel(item.id_kategori).toLocaleLowerCase("id-ID").includes(query))
      .sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.dibuat_pada.localeCompare(a.dibuat_pada));
  }, [transactions, search, typeFilter, monthFilter]);

  function submit(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    event.preventDefault();
    const data = new FormData(form);
    const amount = String(data.get("amount") || "");
    const amountCents = rupiahToCents(amount);
    const date = String(data.get("date") || "");
    const description = String(data.get("description") || "").trim();
    const nextErrors: typeof errors = {};
    if (amountCents === null) nextErrors.amount = "Jumlah harus lebih besar dari nol dan maksimal dua angka desimal.";
    if (!CATEGORIES[type].some((item) => item.id === category)) nextErrors.category = "Pilih kategori yang tersedia.";
    if (!isValidDate(date)) nextErrors.date = "Pilih tanggal transaksi yang valid.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0 || amountCents === null) return;

    const transaction: Transaction = {
      id: crypto.randomUUID(),
      tipe: type,
      jumlah_sen: amountCents,
      id_kategori: category,
      tanggal: date,
      deskripsi: description,
      dibuat_pada: new Date().toISOString()
    };
    try {
      const next = [...transactions, transaction];
      saveTransactions(window.localStorage, next);
      setTransactions(next);
      setStorageError("");
      form.reset();
      setType("Pemasukan");
      setCategory("");
      setTransactionDate(localDateValue());
      setErrors({});
      showToast("Transaksi berhasil disimpan.");
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : "Transaksi tidak dapat disimpan.");
    }
  }

  function exportCsv() {
    if (transactions.length === 0) return showToast("Belum ada transaksi untuk diekspor.");
    const columns = ["tanggal", "tipe", "kategori", "jumlah", "deskripsi", "dibuat_pada"];
    const rows = transactions.slice().sort((a, b) => a.tanggal.localeCompare(b.tanggal)).map((item) =>
      [item.tanggal, item.tipe, categoryLabel(item.id_kategori), centsToDecimalString(item.jumlah_sen), item.deskripsi, item.dibuat_pada]);
    const csv = [columns, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8;" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "rekapan-toko.csv";
    link.click();
    URL.revokeObjectURL(url);
    showToast("File rekapan-toko.csv berhasil diunduh.");
  }

  function downloadBackup() {
    try {
      const backup = createBackup(transactions);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `rekapan-toko-backup-${localDateValue()}.json`;
      link.click();
      URL.revokeObjectURL(url);
      showToast("Backup JSON berhasil diunduh.");
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : "Backup belum dapat dibuat.");
    }
  }

  async function restoreBackup(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setStorageError("File backup melebihi batas 5 MB.");
      input.value = "";
      return;
    }
    if (!window.confirm("Pemulihan akan mengganti seluruh transaksi di browser ini. Lanjutkan?")) {
      input.value = "";
      return;
    }
    try {
      const restored = parseBackup(await file.text());
      saveTransactions(window.localStorage, restored);
      setTransactions(restored);
      setStorageError("");
      showToast(`Backup dipulihkan: ${restored.length} transaksi.`);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : "Pemulihan backup gagal.");
    } finally {
      input.value = "";
    }
  }

  function deleteOne(item: Transaction) {
    if (!window.confirm("Hapus transaksi ini?")) return;
    try {
      const next = transactions.filter((transaction) => transaction.id !== item.id);
      saveTransactions(window.localStorage, next);
      setTransactions(next);
      setStorageError("");
      showToast("Transaksi berhasil dihapus.");
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : "Transaksi tidak dapat dihapus.");
    }
  }

  const hasFilters = Boolean(typeFilter || monthFilter || search.trim());

  function deleteAll() {
    if (!window.confirm("Hapus semua transaksi? Data yang dihapus tidak dapat dikembalikan.")) return;
    try {
      saveTransactions(window.localStorage, []);
      setTransactions([]);
      setStorageError("");
      showToast("Semua transaksi berhasil dihapus.");
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : "Transaksi tidak dapat dihapus.");
    }
  }

  return (
    <div className="page-shell">
      <header className="topbar">
        <a className="brand" href="/"><span className="brand-mark" aria-hidden="true">⌂</span><span className="brand-copy"><strong>rekapan<span>toko</span></strong><small>Rekapan keuangan sederhana</small></span></a>
        <div className="topbar-actions">
          <a className="monthly-nav-link" href="/monthly">Rekapan bulanan <span aria-hidden="true">→</span></a>
          <span className="local-storage-badge">Data lokal browser</span>
        </div>
      </header>

      <main>
        <section className="welcome-row">
          <div><p className="eyebrow">RUANG KEUANGANMU</p><h1>Uang toko, lebih <span>terkendali.</span></h1><p className="welcome-subtitle">Rekap pemasukan dan pengeluaran. Ketahui posisi keuanganmu hari ini.</p></div>
          <div className="today-chip"><span className="calendar-icon" aria-hidden="true">▦</span><span>{todayLabel}</span></div>
        </section>
        {storageError && <div className="storage-error" role="alert">{storageError}</div>}
        <div className="local-storage-notice" role="note">Data hanya tersimpan di browser dan perangkat ini. Gunakan Backup JSON untuk menyimpan salinan atau memindahkan data.</div>

        <section className="summary-grid">
          <article className="summary-card balance-card"><div className="summary-top"><span className="summary-label">Saldo saat ini</span><span className="summary-icon balance-icon">↗</span></div><p className="summary-amount">{formatCents(income - expense)}</p><p className="summary-note">Pemasukan dikurangi pengeluaran</p></article>
          <article className="summary-card"><div className="summary-top"><span className="summary-label">Total pemasukan</span><span className="summary-icon income-icon">↓</span></div><p className="summary-amount income-text">{formatCents(income)}</p><p className="summary-note">Akumulasi uang masuk</p></article>
          <article className="summary-card"><div className="summary-top"><span className="summary-label">Total pengeluaran</span><span className="summary-icon expense-icon">↑</span></div><p className="summary-amount expense-text">{formatCents(expense)}</p><p className="summary-note">Akumulasi uang keluar</p></article>
        </section>

        <section className="panel monthly-panel">
          <div className="monthly-heading"><div><p className="eyebrow">RINGKASAN PERIODE</p><h2>Rekapan keuangan bulanan</h2></div><label className="month-picker"><span>Pilih bulan</span><input type="month" value={monthlyPeriod} onChange={(event) => setMonthlyPeriod(event.target.value)} /></label></div>
          <div className="monthly-metrics">
            <article className="monthly-metric"><span className="monthly-metric-label">Pemasukan bulan terpilih</span><strong className="monthly-metric-value income-text">{formatCents(monthlyIncome)}</strong></article>
            <article className="monthly-metric"><span className="monthly-metric-label">Pengeluaran bulan terpilih</span><strong className="monthly-metric-value expense-text">{formatCents(monthlyExpense)}</strong></article>
            <article className="monthly-metric monthly-net"><span className="monthly-metric-label">Selisih bulan terpilih</span><strong className={`monthly-metric-value ${monthlyIncome - monthlyExpense < BigInt(0) ? "expense-text" : "income-text"}`}>{formatCents(monthlyIncome - monthlyExpense)}</strong></article>
          </div>
          <div className="monthly-footnote"><span>{monthlyLabel}</span><span className="monthly-dot">·</span><span><strong>{monthlyItems.length}</strong> transaksi</span>{monthlyItems.length === 0 && <span className="monthly-empty">Belum ada transaksi pada bulan terpilih.</span>}</div>
        </section>

        <section className="workspace-grid">
          <aside className="panel form-panel">
            <div className="panel-heading"><div><p className="eyebrow">TRANSAKSI BARU</p><h2>Tambah transaksi</h2></div><span className="heading-mark">＋</span></div>
            <form onSubmit={submit} noValidate>
              <fieldset className="type-picker"><legend>Tipe transaksi <span className="required-mark">*</span></legend><div className="type-options">
                <label className={`type-option income-option ${type === "Pemasukan" ? "selected" : ""}`}><input type="radio" name="type" value="Pemasukan" checked={type === "Pemasukan"} onChange={() => { setType("Pemasukan"); setCategory(""); }} /><span className="option-icon">↙</span><span>Pemasukan</span></label>
                <label className={`type-option expense-option ${type === "Pengeluaran" ? "selected" : ""}`}><input type="radio" name="type" value="Pengeluaran" checked={type === "Pengeluaran"} onChange={() => { setType("Pengeluaran"); setCategory(""); }} /><span className="option-icon">↗</span><span>Pengeluaran</span></label>
              </div></fieldset>
              <div className="field"><label htmlFor="amount">Jumlah <span className="required-mark">*</span></label><div className="amount-input"><span>Rp</span><input id="amount" name="amount" type="number" min="0.01" step="0.01" inputMode="decimal" placeholder="0" required /></div>{errors.amount && <small className="field-error">{errors.amount}</small>}</div>
              <div className="field-row">
                <div className="field"><label htmlFor="category">Kategori <span className="required-mark">*</span></label><select id="category" name="category" value={category} onChange={(event) => setCategory(event.target.value)} required><option value="">Pilih kategori</option>{CATEGORIES[type].map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>{errors.category && <small className="field-error">{errors.category}</small>}</div>
                <div className="field"><label htmlFor="date">Tanggal <span className="required-mark">*</span></label><input id="date" name="date" type="date" value={transactionDate} onChange={(event) => setTransactionDate(event.target.value)} required />{errors.date && <small className="field-error">{errors.date}</small>}</div>
              </div>
              <div className="field"><label htmlFor="description">Deskripsi <span className="optional-label">Opsional</span></label><input id="description" name="description" type="text" maxLength={160} placeholder="Contoh: Belanja stok minuman" /></div>
              <button className="primary-button" type="submit"><span>＋</span> Simpan transaksi</button>
              <p className="form-footnote"><span>✦</span> Penyimpanan tidak dikirim ke server.</p>
            </form>
          </aside>

          <section className="panel history-panel">
            <div className="history-heading"><div className="panel-heading"><div><p className="eyebrow">REKAPAN KEUANGAN</p><h2>Riwayat transaksi <span className="count-badge">{transactions.length}</span></h2></div></div><div className="action-buttons"><button className="secondary-button" type="button" onClick={downloadBackup}>Backup JSON</button><label className="secondary-button backup-restore-button">Pulihkan<input type="file" accept="application/json,.json" onChange={restoreBackup} /></label><button className="secondary-button" type="button" onClick={exportCsv}>Export CSV</button><button className="icon-button danger-action" type="button" aria-label="Hapus semua transaksi" onClick={deleteAll}>⌫</button></div></div>
            <div className="filters"><label className="search-box"><span aria-hidden="true">⌕</span><input type="search" placeholder="Cari transaksi..." value={search} onChange={(event) => setSearch(event.target.value)} /></label><select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}><option value="">Semua tipe</option><option value="Pemasukan">Pemasukan</option><option value="Pengeluaran">Pengeluaran</option></select><input type="month" value={monthFilter} onChange={(event) => setMonthFilter(event.target.value)} /></div>
            {visibleTransactions.length > 0 ? <div className="transaction-list">{visibleTransactions.map((item) => <article className="transaction-item" key={item.id}><div className="transaction-main"><span className={`transaction-symbol ${item.tipe === "Pemasukan" ? "income" : "expense"}`}>{item.tipe === "Pemasukan" ? "↙" : "↗"}</span><div className="transaction-info"><p className="transaction-title">{item.deskripsi || categoryLabel(item.id_kategori)}</p><div className="transaction-meta"><span>{dateFormatter.format(new Date(`${item.tanggal}T00:00:00`))}</span><span>·</span><span className="category-label">{categoryLabel(item.id_kategori)}</span></div></div></div><div className="transaction-amount-wrap"><span className={`transaction-amount ${item.tipe === "Pengeluaran" ? "expense" : ""}`}>{item.tipe === "Pemasukan" ? "+" : "−"} {formatCents(item.jumlah_sen)}</span><button className="delete-one" type="button" aria-label="Hapus transaksi" onClick={() => deleteOne(item)}>⌫</button></div></article>)}</div> : <div className="empty-state"><span className="empty-illustration">⌕</span><h3>{hasFilters ? "Transaksi tidak ditemukan" : "Belum ada transaksi"}</h3><p>{hasFilters ? "Coba ubah kata kunci atau filter pencarianmu." : "Transaksi yang kamu simpan akan muncul di sini."}</p></div>}
            <div className="history-footer"><span>Menampilkan <strong>{visibleTransactions.length}</strong> transaksi</span><button className="clear-filters" type="button" onClick={() => { setTypeFilter(""); setMonthFilter(""); setSearch(""); }}>Atur ulang filter</button></div>
          </section>
        </section>
      </main>
      <footer className="page-footer"><span>Rekapan Toko</span><span>Data hanya tersimpan di browser ini.</span></footer>
      {toast && <div className="toast show" role="status">{toast}</div>}
    </div>
  );
}
