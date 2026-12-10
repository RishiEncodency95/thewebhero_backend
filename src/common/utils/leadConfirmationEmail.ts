import { escapeHtml } from "./escapeHtml";
import { emailAddress, leadEmailLayout, type LeadEmailResource } from "./leadEmailLayout";

const copy = {
  "contact-enquiries": {
    subject: "Enquiry received",
    heading: "Thanks for reaching out",
    message: "We've received your enquiry and appreciate you getting in touch.",
    nextStep: "Our team will read your message and get back to you within 24 hours.",
  },
  "quote-requests": {
    subject: "Quote request received",
    heading: "Thanks for sharing your project",
    message: "We've received your quote request. We're looking forward to learning more about what you want to build.",
    nextStep: "We'll review your requirements and get in touch within 24 hours to discuss your scope, timeline, and next steps.",
  },
  "support-requests": {
    subject: "Support request received",
    heading: "Your support request is with us",
    message: "We've received your request. Thank you for taking the time to tell us what happened.",
    nextStep: "Our support team will review the issue and get back to you within 24 hours. Keep your reference ID handy if you have more details to share.",
  },
};

interface LeadConfirmationOptions {
  resource: LeadEmailResource;
  name: string;
  referenceId: string;
  brand: string;
  contact?: { email?: string; phone?: string; whatsapp?: string };
}

export function leadConfirmationEmail({ resource, name, referenceId, brand, contact }: LeadConfirmationOptions) {
  const { heading, message, nextStep, subject: subjectLabel } = copy[resource];
  const subject = `${subjectLabel} · ${referenceId} | ${brand}`;
  const greeting = `Hi ${name.trim() || "there"},`;
  const replyTo = emailAddress(contact?.email);
  const phone = contact?.phone?.trim();
  const phoneDigits = phone?.replace(/\D/g, "");
  const whatsapp = contact?.whatsapp?.replace(/\D/g, "");
  const contactLinks: { label: string; href: string; text: string }[] = [];

  if (replyTo) {
    const followUp = encodeURIComponent(`Re: ${subjectLabel} · ${referenceId}`);
    const address = encodeURIComponent(replyTo).replace("%40", "@");
    contactLinks.push({ label: "Email us", href: `mailto:${address}?subject=${followUp}`, text: replyTo });
  }
  if (phone && phoneDigits) {
    contactLinks.push({ label: "Call us", href: `tel:${phone.startsWith("+") ? "+" : ""}${phoneDigits}`, text: phone });
  }
  if (whatsapp) {
    const followUp = encodeURIComponent(`Hi ${brand}, I'm following up on ${referenceId}.`);
    contactLinks.push({ label: "WhatsApp", href: `https://wa.me/${whatsapp}?text=${followUp}`, text: `https://wa.me/${whatsapp}?text=${followUp}` });
  }

  const contactHtml = contactLinks.length > 0
    ? `<p style="margin:16px 0 0;font-size:14px;line-height:24px;">${contactLinks.map(({ label, href }) =>
        `<a href="${escapeHtml(href)}" style="display:inline-block;margin:0 16px 4px 0;color:#5b21b6;font-weight:700;text-decoration:underline;">${label}</a>`
      ).join("")}</p>`
    : "";

  return {
    subject,
    replyTo,
    text: [
      heading,
      `${greeting}\n\n${message}`,
      `Reference ID: ${referenceId}`,
      `What happens next\n${nextStep}`,
      contactLinks.map(({ label, text }) => `${label}: ${text}`).join("\n"),
      `Best,\nThe ${brand} team`,
    ].filter(Boolean).join("\n\n"),
    html: leadEmailLayout({
      subject,
      preheader: `${subjectLabel}. Reference ID ${referenceId}.`,
      brand,
      heading,
      referenceId,
      intro: `<p style="margin:0 0 12px;">${escapeHtml(greeting)}</p>
          <p style="margin:0 0 22px;">${escapeHtml(message)}</p>`,
      body: `<h2 style="margin:22px 0 6px;font-size:17px;line-height:24px;color:#1e1b35;">What happens next</h2>
          <p style="margin:0;">${escapeHtml(nextStep)}</p>
          ${contactHtml}
          <p style="margin:20px 0 0;">Best,<br><strong>The ${escapeHtml(brand)} team</strong></p>`,
    }),
  };
}
