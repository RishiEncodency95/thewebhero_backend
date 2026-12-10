import { model, Schema } from "mongoose";

export type LeadReferencePrefix = "C" | "Q" | "S";

const LeadReferenceCounter = model("LeadReferenceCounter", new Schema({
  _id: { type: String, required: true },
  sequence: { type: Number, required: true },
}, { versionKey: false }));

const referenceMonth = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
});

export async function nextLeadReferenceId(prefix: LeadReferencePrefix, now = new Date()): Promise<string> {
  const parts = Object.fromEntries(referenceMonth.formatToParts(now).map(({ type, value }) => [type, value]));
  const period = `${parts.year}-${parts.month}`;

  // All lead types reserve numbers from the same document for this month.
  const counter = await LeadReferenceCounter.findOneAndUpdate(
    { _id: `leads:${period}` },
    { $inc: { sequence: 1 } },
    { upsert: true, new: true, writeConcern: { w: "majority" } }
  ).orFail();

  return `THW-${prefix}-${parts.year}${parts.month}${String(counter.sequence).padStart(3, "0")}`;
}
