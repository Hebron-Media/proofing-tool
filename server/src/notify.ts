import nodemailer from 'nodemailer';
import { config } from './config.js';

const transport = config.smtp
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465, // 465 = SSL/TLS, 587 = STARTTLS
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    })
  : null;

/** Sends an email if SMTP is configured; otherwise logs it so nothing breaks in development. */
export async function sendEmail(to: string, subject: string, text: string) {
  if (!transport) {
    console.log(`[email not configured] to=${to} subject="${subject}"\n${text}\n`);
    return;
  }
  try {
    await transport.sendMail({ from: config.smtp!.from, to, subject, text });
  } catch (err) {
    console.error('Email failed', err);
  }
}
