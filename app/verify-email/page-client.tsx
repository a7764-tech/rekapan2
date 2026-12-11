"use client";

import { useEffect, useState } from "react";
export default function VerifyEmailClient() {
  const [message, setMessage] = useState("Memverifikasi email...");
  const [messageType, setMessageType] = useState("");

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    fetch("/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token })
    }).then(async (response) => {
      const data = await response.json();
      setMessage(data.message || "Verifikasi selesai.");
      setMessageType(response.ok ? "success" : "error");
    }).catch(() => {
      setMessage("Verifikasi gagal. Coba lagi.");
      setMessageType("error");
    });
  }, []);

  return (
    <main className="auth-page">
      <div className="auth-shell">
        <section className="auth-card">
          <p className="auth-eyebrow">VERIFIKASI AKUN</p>
          <h1>Status email.</h1>
          <p className={`auth-message ${messageType}`}>{message}</p>
          <a className="auth-submit auth-link" href="/login">Kembali ke masuk</a>
        </section>
      </div>
    </main>
  );
}
