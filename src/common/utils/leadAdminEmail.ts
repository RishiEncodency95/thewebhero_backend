import { escapeHtml } from "./escapeHtml";
import { leadEmailLayout, type LeadEmailResource } from "./leadEmailLayout";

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

function section(title: string, fields: Field[], data: Record<string, unknown>) {
  const rows = fields.map(([key, label]) => ({ label, value: displayValue(data[key]) })).filter(({ value }) => value);
  return {
    html: `<h2 style="margin:22px 0 10px;font-size:17px;line-height:24px;color:#1e1b35;">${title}</h2>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;">
            ${rows.map(({ label, value }) => `<tr><td style="padding:9px 0;border-top:1px solid #ece7f5;">
              <p style="margin:0 0 3px;font-size:13px;line-height:18px;color:#5d5275;font-weight:700;">${label}</p>
              <p style="margin:0;font-size:15px;line-height:22px;overflow-wrap:anywhere;">${escapeHtml(value).replace(/\r?\n/g, "<br>")}</p>
            </td></tr>`).join("")}
          </table>`,
    text: [title, ...rows.map(({ label, value }) => `${label}: ${value}`)].join("\n"),
  };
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
  const details = section(request.title, request.fields, data);
  const url = adminLink(adminUrl, dashboardPath);
  const action = url
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:22px;">
         <tr><td bgcolor="#5b21b6" style="border-radius:8px;">
           <a href="${escapeHtml(url)}" style="display:inline-block;padding:11px 17px;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;">Open in dashboard</a>
         </td></tr>
       </table>`
    : "";

  return {
    subject,
    replyTo,
    text: [title, `Reference ID: ${referenceId}`, submittedBy.text, details.text, url && `Open in dashboard: ${url}`].filter(Boolean).join("\n\n"),
    html: leadEmailLayout({
      subject,
      preheader: `${name} submitted a request. Reference ID ${referenceId}.`,
      brand,
      heading: title,
      referenceId,
      body: `${submittedBy.html}${details.html}${action}`,
    }),
  };
}
