import { z } from "zod";
import { leadPublicFields, optionalText } from "../../../common/factories/leadFields";

const digits = (v?: string) => (v ?? "").replace(/\D/g, "").length;

// Email OR phone: the quick "call me back" form only asks for a phone number.
export const createContactEnquirySchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(254)
      .optional()
      .transform((v) => (v ? v : undefined))
      .pipe(z.string().email().optional()),
    phone: optionalText(30),
    company: optionalText(150),
    service: optionalText(150),
    subject: optionalText(200),
    message: z.string().trim().min(5).max(5000),
    consent: z.literal(true, { errorMap: () => ({ message: "Consent is required" }) }),
    source: optionalText(80),
    ...leadPublicFields,
  })
  .superRefine((d, ctx) => {
    if (!d.email && !d.phone) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter an email or a phone number", path: ["phone"] });
    else if (d.phone && (digits(d.phone) < 10 || digits(d.phone) > 15)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a valid phone number", path: ["phone"] });
  });
