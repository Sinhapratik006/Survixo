/**
 * Outgoing email over SMTP (works with Zoho Mail, Google Workspace, SES,
 * Postmark, Resend's SMTP relay, …). Configured by SMTP_HOST, SMTP_PORT,
 * SMTP_USER, SMTP_PASS and EMAIL_FROM; until those are set, `mailConfigured()`
 * is false and nothing is sent.
 */
import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

let transporter: Transporter | null = null;

export function mailConfigured(): boolean {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && env.EMAIL_FROM);
}

function getTransporter(): Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      // 465 = implicit TLS; other ports (587) upgrade with STARTTLS.
      secure: env.SMTP_PORT === 465,
      requireTLS: env.SMTP_PORT !== 465,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    });
  }
  return transporter;
}

export async function sendMail(msg: { to: string; subject: string; text: string; html?: string }): Promise<void> {
  if (!mailConfigured()) throw new Error('Email is not configured (SMTP_HOST / SMTP_USER / SMTP_PASS / EMAIL_FROM).');
  const info = await getTransporter().sendMail({ from: env.EMAIL_FROM, ...msg });
  logger.info({ messageId: info.messageId, subject: msg.subject }, 'email sent');
}
