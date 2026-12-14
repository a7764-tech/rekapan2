"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { passwordStrength } from "../../lib/finance";
import { readJsonResponse } from "../../lib/http-response";

export default function LoginClient() {
  const router = useRouter();
  const [panel, setPanel] = useState<"login" | "register" | "forgot">("login");
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("");
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState<Record<string, boolean>>({});

  useEffect(() => {
    fetch("/api/auth/me")
      .then(async (response) => {
        const data = await readJsonResponse<{ user?: unknown; message?: string }>(
          response,
          "Sesi akun tidak dapat diperiksa."
        );
        if (!response.ok) {
          throw new Error(data.message || "Sesi akun tidak dapat diperiksa. Coba muat ulang halaman.");
        }
        if (data.user) router.replace("/");
      })
      .catch((error: unknown) => {
        setMessage(error instanceof Error ? error.message : "Sesi akun tidak dapat diperiksa.");
        setMessageType("error");
      });
  }, [router]);

  function showMessage(text: string, type = "") {
    setMessage(text);
    setMessageType(type);
  }

  function togglePassword(id: string) {
    setVisible((current) => ({ ...current, [id]: !current[id] }));
  }

  async function importLegacyTransactions(username: string) {
    const legacyKeys = [
      `rekapanToko_transaksi:${username}`,
      "rekapanToko_transaksi"
    ];
    for (const key of legacyKeys) {
      try {
        const saved = localStorage.getItem(key);
        if (!saved) continue;
        const transactions = JSON.parse(saved);
        if (!Array.isArray(transactions) || transactions.length === 0) continue;
        const response = await fetch("/api/transactions/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ transactions })
        });
        if (response.ok) {
          localStorage.removeItem(key);
        }
      } catch {
        // Data lama tetap tersimpan agar tidak hilang jika formatnya bermasalah.
      }
    }
  }

  async function submitLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const username = String(data.get("username") || "").trim().toLowerCase();
    const password = String(data.get("password") || "");
    const remember = data.get("remember") === "on";
    if (!username || !password) return showMessage("Isi nama pengguna dan kata sandi.", "error");

    setBusy(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password, remember })
      });
      const data = await readJsonResponse<{ message?: string }>(response, "Masuk gagal.");
      if (!response.ok) return showMessage(data.message || "Masuk gagal.", "error");
      await importLegacyTransactions(username);
      router.push("/");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Masuk gagal. Coba lagi.", "error");
    } finally {
      setBusy(false);
    }
  }

  function passwordInput(event: React.ChangeEvent<HTMLInputElement>) {
    const score = passwordStrength(event.target.value);
    const meter = document.querySelector("#password-strength") as HTMLElement | null;
    if (meter) {
      meter.style.width = `${score * 25}%`;
      meter.dataset.score = String(score);
    }
  }

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") || "").trim();
    const email = String(data.get("email") || "").trim().toLowerCase();
    const username = String(data.get("username") || "").trim().toLowerCase();
    const password = String(data.get("password") || "");
    const repeat = String(data.get("repeat") || "");
    if (!name || !email || !username || !password) return showMessage("Lengkapi semua kolom.", "error");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showMessage("Format email belum benar.", "error");
    if (!/^[a-z0-9_]{3,20}$/.test(username)) return showMessage("Nama pengguna 3–20 karakter: huruf kecil, angka, atau garis bawah.", "error");
    if (password.length < 8 || passwordStrength(password) < 2) return showMessage("Kata sandi minimal 8 karakter dan kombinasi huruf serta angka.", "error");
    if (password !== repeat) return showMessage("Kedua kata sandi tidak sama.", "error");

    setBusy(true);
    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, username, password })
      });
      const data = await readJsonResponse<{ message?: string }>(response, "Pendaftaran gagal.");
      if (!response.ok) return showMessage(data.message || "Pendaftaran gagal.", "error");
      await importLegacyTransactions(username);
      router.push("/");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Pendaftaran gagal. Coba lagi.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function forgotPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return showMessage("Masukkan alamat email yang valid.", "error");
    }
    setBusy(true);
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email })
      });
      const data = await readJsonResponse<{ message?: string }>(response, "Permintaan pemulihan gagal.");
      showMessage(data.message || "Permintaan pemulihan telah diproses.", response.ok ? "success" : "error");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Permintaan pemulihan gagal. Coba lagi.", "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-shell">
        <section className="auth-brand">
          <span className="brand-mark" aria-hidden="true">⌂</span>
          <span className="brand-copy"><strong>rekapan<span>toko</span></strong><small>Rekapan keuangan sederhana</small></span>
        </section>
        <section className="auth-card">
          <div className={`auth-tabs ${panel === "forgot" ? "three-tabs" : ""}`} role="tablist">
            <button type="button" className={panel === "login" ? "active" : ""} onClick={() => { setPanel("login"); showMessage(""); }}>Masuk</button>
            <button type="button" className={panel === "register" ? "active" : ""} onClick={() => { setPanel("register"); showMessage(""); }}>Daftar</button>
            <button type="button" className={panel === "forgot" ? "active" : ""} onClick={() => { setPanel("forgot"); showMessage(""); }}>Pemulihan</button>
          </div>

          {panel === "login" ? (
            <form className="auth-form" onSubmit={submitLogin} noValidate>
              <p className="auth-eyebrow">AKSES AKUN</p>
              <h1>Masuk ke aplikasi.</h1>
              <p className="auth-subtitle">Kelola pemasukan dan pengeluaran tokomu. Belum punya akun? Pilih Daftar.</p>
              <label htmlFor="login-username">Nama pengguna</label>
              <input id="login-username" name="username" type="text" autoComplete="username" required />
              <label htmlFor="login-password">Kata sandi</label>
              <div className="password-row">
                <input id="login-password" name="password" type={visible.password ? "text" : "password"} autoComplete="current-password" required />
                <button type="button" onClick={() => togglePassword("password")}>{visible.password ? "Sembunyikan" : "Lihat"}</button>
              </div>
              <label className="remember-row"><input name="remember" type="checkbox" /><span>Ingat saya di perangkat ini</span></label>
              <button className="auth-submit" type="submit" disabled={busy}>Masuk</button>
              <button className="auth-text-button" type="button" onClick={() => { setPanel("forgot"); showMessage(""); }}>Lupa kata sandi?</button>
              <button className="auth-text-button" type="button" onClick={() => { setPanel("register"); showMessage(""); }}>Belum punya akun? Daftar</button>
            </form>
          ) : panel === "forgot" ? (
            <form className="auth-form" onSubmit={forgotPassword} noValidate>
              <p className="auth-eyebrow">PEMULIHAN AKUN</p>
              <h1>Pulihkan kata sandi.</h1>
              <p className="auth-subtitle">Masukkan email yang digunakan saat membuat akun.</p>
              <label htmlFor="forgot-email">Email</label>
              <input id="forgot-email" name="email" type="email" autoComplete="email" required />
              <button className="auth-submit" type="submit" disabled={busy}>Kirim tautan pemulihan</button>
              <button className="auth-text-button" type="button" onClick={() => setPanel("login")}>Kembali ke masuk</button>
            </form>
          ) : (
            <form className="auth-form" onSubmit={register} noValidate>
              <p className="auth-eyebrow">AKUN BARU</p>
              <h1>Buat akun toko.</h1>
              <p className="auth-subtitle">Satu akun untuk mencatat keuanganmu. Setelah daftar, kamu langsung masuk.</p>
              <label htmlFor="register-name">Nama lengkap</label>
              <input id="register-name" name="name" type="text" autoComplete="name" required />
              <label htmlFor="register-email">Email</label>
              <input id="register-email" name="email" type="email" autoComplete="email" required />
              <label htmlFor="register-username">Nama pengguna</label>
              <input id="register-username" name="username" type="text" autoComplete="username" required />
              <small className="field-help">Huruf kecil, angka, atau garis bawah (3–20 karakter).</small>
              <label htmlFor="register-password">Kata sandi</label>
              <div className="password-row">
                <input id="register-password" name="password" type={visible.registerPassword ? "text" : "password"} autoComplete="new-password" required onChange={passwordInput} />
                <button type="button" onClick={() => togglePassword("registerPassword")}>{visible.registerPassword ? "Sembunyikan" : "Lihat"}</button>
              </div>
              <div className="password-meter"><span id="password-strength" /></div>
              <small className="field-help">Minimal 8 karakter dan kombinasi huruf serta angka.</small>
              <label htmlFor="register-repeat">Ulangi kata sandi</label>
              <div className="password-row">
                <input id="register-repeat" name="repeat" type={visible.repeat ? "text" : "password"} autoComplete="new-password" required />
                <button type="button" onClick={() => togglePassword("repeat")}>{visible.repeat ? "Sembunyikan" : "Lihat"}</button>
              </div>
              <button className="auth-submit" type="submit" disabled={busy}>Buat akun</button>
              <button className="auth-text-button" type="button" onClick={() => { setPanel("login"); showMessage(""); }}>Sudah punya akun? Masuk</button>
            </form>
          )}
          {message && <p className={`auth-message ${messageType}`}>{message}</p>}
        </section>
        <p className="auth-note">Data akun dan transaksi tersimpan aman di database aplikasi.</p>
      </div>
    </main>
  );
}
