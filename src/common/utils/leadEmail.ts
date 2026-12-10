export type LeadEmailResource = "contact-enquiries" | "quote-requests" | "support-requests";

export function emailAddress(value?: string) {
  const address = value?.trim();
  return address && /^[^\s@<>,;?]+@[^\s@<>,;?]+\.[^\s@<>,;?]+$/.test(address) ? address : undefined;
}
