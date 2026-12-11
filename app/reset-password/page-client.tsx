"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { passwordStrength } from "../../lib/finance";

export default function ResetPasswordClient() {
  const router = useRouter();
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password") || "");
    const repeat = String(data.get("repeat") || "");
    if (password.length < 8 || passwordStrength(password) < 2) {
      setMessage("Kata sandi minimal 8 karakter dan kombinasi huruf serta angka.");
      setMessageType("error");
      return;
    }
    if (password !== repeat) {
      setMessage("Kedua kata sandi tidak sama.");
      setMessageType("error");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: new URLSearchParams(window.location.search).get("token"), password })
      });
      const data = await response.json();
      setMessage(data.message || "Pemulihan gagal.");
      setMessageType(response.ok ? "success" : "error");
      if (response.ok) setTimeout(() => router.push("/login"), 1200);
    } catch {
      setMessage("Pemulihan gagal. Coba lagi.");
      setMessageType("error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-shell">
        <section className="auth-card">
          <form className="auth-form" onSubmit={submit}>
            <p className="auth-eyebrow">PEMULIHAN AKUN</p>
            <h1>Atur kata sandi baru.</h1>
            <p className="auth-subtitle">Tautan pemulihan hanya berlaku satu kali.</p>
            <label htmlFor="reset-password">Kata sandi baru</label>
            <input id="reset-password" name="password" type="password" autoComplete="new-password" required />
            <label htmlFor="reset-repeat">Ulangi kata sandi</label>
            <input id="reset-repeat" name="repeat" type="password" autoComplete="new-password" required />
            <button className="auth-submit" type="submit" disabled={busy}>Simpan kata sandi</button>
          </form>
          {message && <p className={`auth-message ${messageType}`}>{message}</p>}
        </section>
      </div>
    </main>
  );
}
