import type { LeadEmailResource } from "./leadEmail";

type Field = readonly [key: string, label: string];

const CONTACT_FIELDS: Field[] = [
  ["name", "Name"], ["email", "Email address"], ["phone", "Phone"],
  ["company", "Company"], ["companyName", "Company"], ["country", "Country"],
  ["preferredContactMethod", "Preferred contact method"],
];

const REQUEST_FIELDS: Record<LeadEmailResource, { title: string; fields: Field[] }> = {
  "contact-enquiries": {
    title: "Enquiry details",
    fields: [["service", "Service"], ["subject", "Subject"], ["message", "Message"], ["source", "Source"], ["consent", "Consent given"]],
  },
  "quote-requests": {
    title: "Project details",
    fields: [
      ["service", "Service"], ["budget", "Budget"], ["timeline", "Timeline"], ["priority", "Priority"],
      ["summary", "Project summary"], ["projectType", "Project type"], ["projectStatus", "Project status"],
      ["industry", "Industry"], ["goals", "Goals"], ["features", "Required features"], ["platforms", "Platforms"],
      ["technologyPreferences", "Preferred technologies"], ["existingUrl", "Existing website"],
      ["referenceLinks", "Reference links"], ["preferredStartDate", "Preferred start date"],
      ["additionalNotes", "Additional notes"], ["attachmentName", "Attachment name"], ["consent", "Consent given"],
    ],
  },
  "support-requests": {
    title: "Support details",
    fields: [["subject", "Subject"], ["priority", "Priority"], ["description", "Issue description"]],
  },
};

function displayValue(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).join(", ");
  return "";
}

const SOURCE_LABELS: Readonly<Record<string, string | undefined>> = {
  website: "Website",
  "contact-page": "Contact page",
  callback: "Callback form",
};

function section(title: string, fields: Field[], data: Record<string, unknown>) {
  const rows = fields.map(([key, label]) => ({ label, value: displayValue(data[key]) })).filter(({ value }) => value);
  const lines = rows.map(({ label, value }) => `${label}: ${value.replace(/\r\n?|\n/g, "\n  ")}`);
  return lines.length ? [title, ...lines].join("\n") : "";
}

function adminLink(adminUrl: string, dashboardPath: string): string | undefined {
  try {
    const url = new URL(dashboardPath, adminUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

interface LeadAdminEmailOptions {
  resource: LeadEmailResource;
  title: string;
  brand: string;
  name: string;
  referenceId: string;
  replyTo?: string;
  adminUrl: string;
  dashboardPath: string;
  data: Record<string, unknown>;
}

export function leadAdminEmail({ resource, title, brand, name, referenceId, replyTo, adminUrl, dashboardPath, data }: LeadAdminEmailOptions) {
  const subject = `${title} · ${referenceId} | ${brand}`;
  const submittedBy = section("Submitted by", CONTACT_FIELDS, { ...data, name });
  const request = REQUEST_FIELDS[resource];
  const source = displayValue(data.source);
  const details = section(request.title, request.fields, {
    ...data,
    source: Object.hasOwn(SOURCE_LABELS, source) ? SOURCE_LABELS[source] : source,
  });
  const url = adminLink(adminUrl, dashboardPath);

  return {
    subject,
    replyTo,
    text: [
      "Hello team,",
      `A ${title.toLowerCase()} was submitted to ${brand}.`,
      `Reference ID: ${referenceId}`,
      submittedBy,
      details,
      url && `Open in dashboard\n${url}`,
    ].filter(Boolean).join("\n\n"),
  };
}
