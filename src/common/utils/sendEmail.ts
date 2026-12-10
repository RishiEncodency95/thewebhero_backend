import nodemailer from "nodemailer";
import { env } from "../../config/env";
import { logger } from "../../config/logger";

const hasValidSmtp = Boolean(
  env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && env.SMTP_PASS !== "your_email_app_password"
);

const transporter = hasValidSmtp
  ? nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT ?? 587,
      secure: (env.SMTP_PORT ?? 587) === 465,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    })
  : null;

interface SendEmailOptions {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
}

export const sendEmail = async ({ to, subject, text, replyTo }: SendEmailOptions): Promise<void> => {
  if (!transporter) {
    logger.warn(`SMTP not configured. Skipping email to ${to} - "${subject}"`);
    return;
  }

  await transporter.sendMail({ from: env.SMTP_FROM, to, subject, text, replyTo });
};
