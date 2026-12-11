type MailOptions = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

function getSmtpConfig() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || "587");
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass || !Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error("SMTP_HOST, SMTP_USER, SMTP_PASS, dan SMTP_PORT yang valid wajib dikonfigurasi.");
  }
  return { host, port, user, pass, from: process.env.SMTP_FROM || user };
}

async function createSmtpTransport() {
  const config = getSmtpConfig();
  const { default: nodemailer } = await import("nodemailer");
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
    auth: { user: config.user, pass: config.pass }
  });
  return { config, transporter };
}

export async function sendMail(options: MailOptions) {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || "587");
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) {
    if (process.env.NODE_ENV === "development") {
      console.info("[MAIL-FALLBACK]", JSON.stringify({ to: options.to, subject: options.subject, text: options.text }));
      return false;
    }
    throw new Error("SMTP_HOST, SMTP_USER, and SMTP_PASS must be configured outside development.");
  }
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error("SMTP_PORT must be an integer between 1 and 65535.");
  }
  const { config, transporter } = await createSmtpTransport();
  await transporter.sendMail({
    from: config.from,
    to: options.to,
    subject: options.subject,
    text: options.text,
    html: options.html
  });
  return true;
}

export async function verifySmtpConnection() {
  const { transporter } = await createSmtpTransport();
  await transporter.verify();
}
