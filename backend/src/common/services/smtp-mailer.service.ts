// =========================================================================
// SMTP MAILER SERVICE (PROMPT 10/10)
// Supports operational notifications via SMTP with strict CRLF header
// injection blocking, timeouts, and secret-safe error logging.
// Honest status: requires live SMTP_* credentials in environment.
// =========================================================================

import nodemailer, { Transporter } from 'nodemailer';
import { sanitizeForLog } from '../middleware/error-handler';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface SendEmailResult {
  sent: boolean;
  skipped?: boolean;
  reason?: string;
  messageId?: string;
}

const PLACEHOLDER_RE = /^(your_|change_me|example|smtp\.example\.com)/i;

export function getSmtpConfig(env: NodeJS.ProcessEnv = process.env): SmtpConfig | null {
  const host = (env.SMTP_HOST || '').trim();
  const user = (env.SMTP_USER || '').trim();
  const pass = (env.SMTP_PASS || '').trim();
  const from = (env.SMTP_FROM || '').trim() || user;
  const rawPort = (env.SMTP_PORT || '587').trim();
  const port = /^\d+$/.test(rawPort) ? Number(rawPort) : 587;
  const secure = (env.SMTP_SECURE || '').trim().toLowerCase() === 'true' || port === 465;

  if (!host || !from || !user || !pass) return null;
  if (PLACEHOLDER_RE.test(host) || PLACEHOLDER_RE.test(user) || PLACEHOLDER_RE.test(pass)) {
    return null;
  }
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return { host, port, secure, user, pass, from };
}

export function isSmtpConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return getSmtpConfig(env) !== null;
}

export function sanitizeEmailHeaderValue(value: string, fieldName: string): string {
  if (typeof value !== 'string') {
    throw new Error(`INVALID_EMAIL_HEADER: ${fieldName} must be a string.`);
  }
  if (/[\r\n\0]/.test(value)) {
    throw new Error(`EMAIL_HEADER_INJECTION_BLOCKED: ${fieldName} contains CR/LF/NUL characters.`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(`INVALID_EMAIL_HEADER: ${fieldName} cannot be empty.`);
  }
  return trimmed;
}

export function createSmtpTransporter(config: SmtpConfig): Transporter {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.user,
      pass: config.pass,
    },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 10000,
  });
}

function redactSecret(msg: string, secret?: string): string {
  let out = sanitizeForLog(msg);
  if (secret && secret.length >= 4) {
    out = out.split(secret).join('[REDACTED]');
  }
  return out;
}

export async function verifySmtpConnection(
  env: NodeJS.ProcessEnv = process.env,
  transporterFactory: (cfg: SmtpConfig) => Pick<Transporter, 'verify'> = createSmtpTransporter
): Promise<{ ok: boolean; status: 'VERIFIED' | 'BLOCKED' | 'FAILED'; reason?: string }> {
  const cfg = getSmtpConfig(env);
  if (!cfg) {
    return { ok: false, status: 'BLOCKED', reason: 'SMTP credentials not configured or placeholder values detected.' };
  }
  const transporter = transporterFactory(cfg);
  try {
    await transporter.verify();
    return { ok: true, status: 'VERIFIED' };
  } catch (err: any) {
    return {
      ok: false,
      status: 'FAILED',
      reason: redactSecret(String(err?.message || err), cfg.pass),
    };
  }
}

export async function sendOperationalEmail(
  input: SendEmailInput,
  opts: {
    env?: NodeJS.ProcessEnv;
    transporter?: Pick<Transporter, 'sendMail'>;
  } = {}
): Promise<SendEmailResult> {
  const env = opts.env ?? process.env;
  const to = sanitizeEmailHeaderValue(input.to, 'to');
  const subject = sanitizeEmailHeaderValue(input.subject, 'subject');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    throw new Error('INVALID_EMAIL_RECIPIENT: Invalid recipient email format.');
  }

  const cfg = getSmtpConfig(env);
  if (!cfg && !opts.transporter) {
    return { sent: false, skipped: true, reason: 'SMTP_NOT_CONFIGURED' };
  }
  const from = sanitizeEmailHeaderValue(cfg?.from || 'no-reply@example.invalid', 'from');
  const transporter = opts.transporter ?? createSmtpTransporter(cfg!);

  try {
    const info = await transporter.sendMail({
      from,
      to,
      subject,
      text: input.text,
      ...(input.html ? { html: input.html } : {}),
    });
    return { sent: true, messageId: info?.messageId };
  } catch (err: any) {
    return {
      sent: false,
      reason: redactSecret(String(err?.message || err), cfg?.pass),
    };
  }
}
