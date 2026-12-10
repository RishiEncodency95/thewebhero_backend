import { escapeHtml } from "./escapeHtml";

export type LeadEmailResource = "contact-enquiries" | "quote-requests" | "support-requests";

export function emailAddress(value?: string) {
  const address = value?.trim();
  return address && /^[^\s@<>,;?]+@[^\s@<>,;?]+\.[^\s@<>,;?]+$/.test(address) ? address : undefined;
}

interface LeadEmailLayoutOptions {
  subject: string;
  preheader: string;
  brand: string;
  heading: string;
  referenceId: string;
  intro?: string;
  body: string;
}

export function leadEmailLayout({ subject, preheader, brand, heading, referenceId, intro = "", body }: LeadEmailLayoutOptions) {
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background-color:#f3f1fa;font-family:Arial,Helvetica,sans-serif;color:#1e1b35;">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f3f1fa">
    <tr><td align="center" style="padding:24px 12px;">
      <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#ffffff" style="max-width:600px;border:1px solid #e5def5;border-radius:16px;">
        <tr><td bgcolor="#371773" style="padding:24px 26px 28px;border-radius:15px 15px 0 0;background-image:linear-gradient(110deg,#371773,#5b21b6);">
          <p style="margin:0 0 16px;font-size:15px;line-height:20px;font-weight:700;color:#e9ddff;">${escapeHtml(brand)}</p>
          <h1 style="margin:0;font-size:28px;line-height:34px;color:#ffffff;">${escapeHtml(heading)}</h1>
        </td></tr>
        <tr><td style="padding:26px;font-size:16px;line-height:25px;color:#302943;overflow-wrap:anywhere;">
          ${intro}
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr><td bgcolor="#f3edff" style="padding:14px 16px;border:1px solid #e8dcff;border-radius:10px;">
              <p style="margin:0 0 4px;font-size:13px;line-height:18px;font-weight:700;color:#5b21b6;">Reference ID</p>
              <p style="margin:0;font-family:Consolas,monospace;font-size:17px;line-height:24px;font-weight:700;color:#251348;">${escapeHtml(referenceId)}</p>
            </td></tr>
          </table>
          ${body}
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;
}
