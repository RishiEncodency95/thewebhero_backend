import { emailAddress, type LeadEmailResource } from "./leadEmail";

const copy = {
  "contact-enquiries": {
    subject: "Enquiry received",
    message: "Thank you for getting in touch. We have received your enquiry.",
    nextStep: "Our team will review your message and respond within 24 hours.",
  },
  "quote-requests": {
    subject: "Quote request received",
    message: "Thank you for sharing your project requirements. We have received your quote request.",
    nextStep: "Our team will review your requirements and contact you within 24 hours to discuss your project.",
  },
  "support-requests": {
    subject: "Support request received",
    message: "We have received your support request.",
    nextStep: "Our support team will review the issue and respond within 24 hours.",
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
  const { message, nextStep, subject: subjectLabel } = copy[resource];
  const subject = `${subjectLabel} · ${referenceId} | ${brand}`;
  const greeting = `Hello ${name.trim() || "there"},`;
  const replyTo = emailAddress(contact?.email);
  const phone = contact?.phone?.trim();
  const whatsapp = contact?.whatsapp?.replace(/\D/g, "");
  const contactDetails = [
    replyTo && `Email: ${replyTo}`,
    phone && /\d/.test(phone) && `Phone: ${phone}`,
    whatsapp && `WhatsApp: +${whatsapp}`,
  ].filter(Boolean).join("\n");

  return {
    subject,
    replyTo,
    text: [
      greeting,
      message,
      `Reference ID: ${referenceId}`,
      nextStep,
      replyTo && "If you have any additional information, please reply to this email and include your reference ID.",
      contactDetails,
      `Kind regards,\n${brand} team`,
    ].filter(Boolean).join("\n\n"),
  };
}
