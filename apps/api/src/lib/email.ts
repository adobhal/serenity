import nodemailer, { type Transporter } from 'nodemailer';
import type { AppConfig } from '../config.js';

export interface EmailMessage {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

export class MailgunEmailSender implements EmailSender {
  constructor(private readonly config: AppConfig) {}

  async send(message: EmailMessage): Promise<void> {
    const toList = Array.isArray(message.to) ? message.to.join(',') : message.to;
    const form = new URLSearchParams();
    form.set('from', this.config.EMAIL_FROM);
    form.set('to', toList);
    form.set('subject', message.subject);
    form.set('text', message.text);
    if (message.html) form.set('html', message.html);

    const url = `https://api.mailgun.net/v3/${this.config.MAILGUN_DOMAIN}/messages`;
    const auth = Buffer.from(`api:${this.config.MAILGUN_API_KEY}`).toString('base64');
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`Mailgun send failed (${res.status}): ${await res.text()}`);
    }
  }
}

export class SmtpEmailSender implements EmailSender {
  private readonly transporter: Transporter;

  constructor(private readonly config: AppConfig) {
    this.transporter = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: false,
    });
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.config.EMAIL_FROM,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  }
}

export class InMemoryEmailSender implements EmailSender {
  public readonly sent: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }
}

export function createEmailSender(config: AppConfig): EmailSender {
  if (config.EMAIL_PROVIDER === 'mailgun') {
    if (!config.MAILGUN_API_KEY || !config.MAILGUN_DOMAIN) {
      throw new Error(
        'EMAIL_PROVIDER=mailgun requires both MAILGUN_API_KEY and MAILGUN_DOMAIN to be configured.',
      );
    }
    return new MailgunEmailSender(config);
  }
  if (config.EMAIL_PROVIDER === 'noop' || config.NODE_ENV === 'test') {
    return new InMemoryEmailSender();
  }
  return new SmtpEmailSender(config);
}
