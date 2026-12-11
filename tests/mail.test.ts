import assert from "node:assert/strict";
import test from "node:test";
import { sendMail } from "../lib/server/mail.ts";

function setEnvironment(name: string, value: string | undefined) {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else Reflect.set(process.env, name, value);
}

test("mail fallback is limited to development", async () => {
  const originalEnvironment = process.env.NODE_ENV;
  const smtpVariables = ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "SMTP_PORT", "SMTP_FROM"] as const;
  const originalSmtp = Object.fromEntries(smtpVariables.map((name) => [name, process.env[name]]));
  for (const name of smtpVariables) setEnvironment(name, undefined);

  try {
    setEnvironment("NODE_ENV", "production");
    await assert.rejects(
      sendMail({ to: "user@example.test", subject: "Reset", text: "https://example.test/reset?token=secret", html: "" }),
      /SMTP_HOST/
    );

    setEnvironment("NODE_ENV", "development");
    let logged = "";
    const originalInfo = console.info;
    console.info = (...values: unknown[]) => { logged = values.join(" "); };
    try {
      assert.equal(await sendMail({
        to: "user@example.test",
        subject: "Reset",
        text: "https://example.test/reset?token=secret",
        html: ""
      }), false);
    } finally {
      console.info = originalInfo;
    }
    assert.match(logged, /token=secret/);
  } finally {
    setEnvironment("NODE_ENV", originalEnvironment);
    for (const name of smtpVariables) {
      setEnvironment(name, originalSmtp[name]);
    }
  }
});
