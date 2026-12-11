import request from "supertest";
import app from "../../src/app";
import { Role } from "../../src/modules/roles/role.model";
import { User } from "../../src/modules/users/user.model";
import { QuoteRequest } from "../../src/modules/leads/quote-request/quoteRequest.model";
import { ContactEnquiry } from "../../src/modules/leads/contact-enquiry/contactEnquiry.model";
import { SupportRequest } from "../../src/modules/leads/support-request/supportRequest.model";
import { Notification } from "../../src/modules/notifications/notification.model";
import { portfolio } from "../../src/content/editorial";
import { settings } from "../../src/content/site";
import * as mailer from "../../src/common/utils/sendEmail";
import { env } from "../../src/config/env";
import { nextLeadReferenceId } from "../../src/common/factories/leadReference";
import { signAccessToken } from "../../src/common/utils/tokens";

const EMAIL = "lead-admin@thewebhero.com";
const PASSWORD = "SuperSecret123";

async function loginAsAdmin() {
  const role = await Role.create({ name: "super-admin", permissions: [], isSystem: true });
  await User.create({ name: "Lead Admin", email: EMAIL, password: PASSWORD, role: role._id });
  const res = await request(app).post("/api/v1/auth/login").send({ email: EMAIL, password: PASSWORD });
  return res.body.data.accessToken as string;
}

// Shape sent by twh_frontend's QuoteForm (empty strings for untouched fields).
const quotePayload = {
  fullName: "Asha Verma",
  companyName: "",
  email: "Asha@Example.com",
  phone: "+91 90000 00000",
  country: "",
  preferredContactMethod: "WhatsApp",
  service: "Web Development",
  projectType: "Custom Web Application",
  industry: "Healthcare",
  existingUrl: "",
  projectStatus: "New Project",
  summary: "We need a patient booking portal with an admin dashboard.",
  goals: "",
  features: ["Online booking", "Payments"],
  platforms: ["Web Desktop"],
  technologyPreferences: ["Next.js / React"],
  referenceLinks: "",
  budget: "₹1–5 Lakh",
  timeline: "1 – 2 Months",
  priority: "Urgent",
  preferredStartDate: "",
  additionalNotes: "",
  consent: true,
  honeypot: "",
  pageUrl: "https://thewebhero.in/get-a-quote",
};

describe("Lead capture", () => {
  it("stores a quote request with every form field and returns only a reference id", async () => {
    await loginAsAdmin();

    const res = await request(app).post("/api/v1/quote-requests").send(quotePayload);

    expect(res.status).toBe(201);
    expect(Object.keys(res.body.data)).toEqual(["referenceId"]);
    expect(res.body.data.referenceId).toMatch(/^THW-Q-\d{6}001$/);

    const saved = await QuoteRequest.findOne({ referenceId: res.body.data.referenceId }).lean();
    expect(saved).toMatchObject({
      fullName: "Asha Verma",
      email: "asha@example.com",
      preferredContactMethod: "WhatsApp",
      priority: "Urgent",
      features: ["Online booking", "Payments"],
      status: "new",
      consent: true,
    });
    expect(saved?.companyName).toBeUndefined();
    expect(saved?.meta?.pageUrl).toBe("https://thewebhero.in/get-a-quote");
  });

  it("ignores server-only fields sent by the public", async () => {
    const res = await request(app)
      .post("/api/v1/quote-requests")
      .send({ ...quotePayload, status: "resolved", notes: "hacked", referenceId: "X" });

    expect(res.status).toBe(201);
    const saved = await QuoteRequest.findOne({ referenceId: res.body.data.referenceId }).lean();
    expect(saved?.status).toBe("new");
    expect(saved?.notes).toBe("");
  });

  it("assigns one sequence to concurrent requests across all form types and preserves older references", async () => {
    const legacyId = "TWH-C-260412-7KD2";
    const contact = { name: "Asha Verma", email: "asha@example.com", message: "Need a new website", consent: true };
    const legacy = await ContactEnquiry.create({ ...contact, referenceId: legacyId });

    const responses = await Promise.all([
      request(app).post("/api/v1/contact-enquiries").send(contact),
      request(app).post("/api/v1/quote-requests").send(quotePayload),
      request(app).post("/api/v1/support-requests").send({
        name: "Asha Verma", email: "asha@example.com", subject: "Help signing in", description: "I cannot sign in to my account.",
      }),
    ]);
    expect(responses.map(({ status }) => status)).toEqual([201, 201, 201]);
    const ids: string[] = responses.map(({ body }) => body.data.referenceId);
    expect(ids).toEqual([
      expect.stringMatching(/^THW-C-\d{9}$/),
      expect.stringMatching(/^THW-Q-\d{9}$/),
      expect.stringMatching(/^THW-S-\d{9}$/),
    ]);
    expect(ids.map((id) => id.slice(-3)).sort()).toEqual(["001", "002", "003"]);
    expect(await ContactEnquiry.findById(legacy.id).lean()).toMatchObject({ referenceId: legacyId });

    await QuoteRequest.deleteOne({ referenceId: ids[1] });
    const next = await request(app).post("/api/v1/contact-enquiries").send(contact);
    expect(next.status).toBe(201);
    expect(next.body.data.referenceId).toMatch(/^THW-C-\d{6}004$/);
  });

  it("starts a new sequence at the beginning of the month in India", async () => {
    const beforeMidnight = new Date("2026-12-31T18:29:59.999Z");
    const afterMidnight = new Date("2026-12-31T18:30:00.000Z");

    expect(await nextLeadReferenceId("C", beforeMidnight)).toBe("THW-C-202612001");
    expect(await nextLeadReferenceId("Q", beforeMidnight)).toBe("THW-Q-202612002");
    expect(await nextLeadReferenceId("S", afterMidnight)).toBe("THW-S-202701001");
    expect(await nextLeadReferenceId("C", afterMidnight)).toBe("THW-C-202701002");
  });

  it("rejects a submission without consent", async () => {
    const res = await request(app).post("/api/v1/quote-requests").send({ ...quotePayload, consent: false });
    expect(res.status).toBe(400);
    expect(await QuoteRequest.countDocuments()).toBe(0);
  });

  it("silently drops honeypot submissions", async () => {
    const res = await request(app).post("/api/v1/contact-enquiries").send({
      name: "Bot",
      email: "bot@spam.com",
      message: "Buy cheap things now",
      consent: true,
      honeypot: "http://spam.example",
    });
    expect(res.status).toBe(201);
    expect(await ContactEnquiry.countDocuments()).toBe(0);

    const accepted = await request(app).post("/api/v1/contact-enquiries").send({
      name: "Ravi", email: "ravi@example.com", message: "Need a new website", consent: true,
    });
    expect(accepted.status).toBe(201);
    expect(accepted.body.data.referenceId).toMatch(/^THW-C-\d{6}001$/);
  });

  it("accepts a callback request with a phone number and no email", async () => {
    const res = await request(app).post("/api/v1/contact-enquiries").send({
      name: "Sunita", phone: "+91 98765 43210", service: "Website Development",
      message: "Please call me back about Website Development.", consent: true, source: "callback",
    });
    expect(res.status).toBe(201);
    const doc = await ContactEnquiry.findOne().lean();
    expect(doc?.phone).toBe("+91 98765 43210");
    expect(doc?.email).toBeUndefined();
  });

  it("rejects a contact enquiry with neither email nor phone, or a too-short phone", async () => {
    const base = { name: "Amit", message: "Hello there", consent: true };
    const none = await request(app).post("/api/v1/contact-enquiries").send(base);
    expect(none.status).toBe(400);
    expect(none.body.data.phone).toBeDefined();
    const short = await request(app).post("/api/v1/contact-enquiries").send({ ...base, phone: "12345" });
    expect(short.status).toBe(400);
    const badEmail = await request(app).post("/api/v1/contact-enquiries").send({ ...base, email: "not-an-email" });
    expect(badEmail.status).toBe(400);
  });

  it("notifies admins about a new contact enquiry", async () => {
    await loginAsAdmin();
    await request(app)
      .post("/api/v1/contact-enquiries")
      .send({ name: "Ravi", email: "ravi@example.com", message: "Need an app quote", consent: true, service: "Mobile Apps" });

    // Notification is fire-and-forget; give it a tick.
    await new Promise((r) => setTimeout(r, 200));
    const n = await Notification.findOne().lean();
    expect(n?.title).toBe("New contact enquiry");
    expect(n?.message).toContain("Ravi");
  });

  it.each([
    {
      path: "contact-enquiries",
      subject: "Enquiry received",
      adminSubject: "New contact enquiry",
      detail: "Message: I'd like to discuss a website.",
      payload: { name: "Asha <Team>", email: "visitor@example.com", message: "I'd like to discuss a website.", consent: true },
    },
    {
      path: "quote-requests",
      subject: "Quote request received",
      adminSubject: "New quote request",
      detail: "Budget: ₹1–5 Lakh",
      payload: { ...quotePayload, fullName: "Asha <Team>", email: "visitor@example.com" },
    },
    {
      path: "support-requests",
      subject: "Support request received",
      adminSubject: "New support request",
      detail: "Issue description: I cannot sign in to my account.",
      payload: { name: "Asha <Team>", email: "visitor@example.com", subject: "Help signing in", description: "I cannot sign in to my account." },
    },
  ])("prepares both $path emails and delivers the confirmation even when the alert fails", async ({ path, subject, adminSubject, detail, payload }) => {
    const contactEmail = path === "support-requests" ? undefined : "help@example.com";
    const leadsEmail = "leads@example.com";
    await settings.Model.create({ siteName: "TheWebHero", contact: { email: contactEmail }, notifications: { leadsEmail } });

    type Email = Parameters<typeof mailer.sendEmail>[0];
    let recordConfirmation!: (email: Email) => void;
    const confirmation = new Promise<Email>((resolve) => { recordConfirmation = resolve; });
    const send = jest.spyOn(mailer, "sendEmail").mockImplementation(async (email) => {
      if (email.subject.startsWith("New ")) throw new Error("Admin mailbox unavailable");
      recordConfirmation(email);
    });

    try {
      const response = await request(app).post(`/api/v1/${path}`).send(payload);
      expect(response.status).toBe(201);
      const { referenceId } = response.body.data;
      const email = await confirmation;

      expect(email.to).toBe(payload.email);
      expect(email.replyTo).toBe(contactEmail || env.LEADS_NOTIFY_EMAIL || leadsEmail);
      expect(email.subject).toBe(`${subject} · ${referenceId} | TheWebHero`);
      expect(email.text).toContain("Hello Asha <Team>,");
      expect(email.text).toContain(`Reference ID: ${referenceId}`);
      expect(email.text).not.toContain(detail);
      expect(email).not.toHaveProperty("html");
      expect(email).not.toHaveProperty("attachments");

      expect(send).toHaveBeenCalledTimes(2);
      const admin = send.mock.calls.map(([message]) => message).find((message) => message.subject.startsWith("New "));
      expect(admin?.to).toBe(env.LEADS_NOTIFY_EMAIL || leadsEmail);
      expect(admin?.replyTo).toBe(payload.email);
      expect(admin?.subject).toBe(`${adminSubject} · ${referenceId} | TheWebHero`);
      expect(admin?.text).toContain("Name: Asha <Team>");
      expect(admin?.text).toContain("Open in dashboard");
      expect(admin?.text).toContain(`/dashboard/${path}?id=`);
      expect(admin?.text).toContain(detail);
      expect(admin).not.toHaveProperty("html");
      expect(admin).not.toHaveProperty("attachments");
    } finally {
      send.mockRestore();
    }
  });

  it("lets admins list, search, update and count leads", async () => {
    const token = await loginAsAdmin();
    await request(app).post("/api/v1/quote-requests").send(quotePayload);
    await request(app).post("/api/v1/quote-requests").send({ ...quotePayload, fullName: "Karan Mehta", email: "karan@example.com" });

    expect((await request(app).get("/api/v1/quote-requests")).status).toBe(401);

    const auth = { Authorization: `Bearer ${token}` };
    const list = await request(app).get("/api/v1/quote-requests?search=karan").set(auth);
    expect(list.status).toBe(200);
    expect(list.body.data.items).toHaveLength(1);

    const id = list.body.data.items[0]._id;
    const patch = await request(app).patch(`/api/v1/quote-requests/${id}`).set(auth).send({ status: "in-progress", notes: "Called client" });
    expect(patch.status).toBe(200);
    expect(patch.body.data).toMatchObject({ status: "in-progress", notes: "Called client" });
    const logs = await request(app).get("/api/v1/audit-logs").query({ resourceId: id, action: "update" }).set(auth);
    expect(logs.body.data.items).toHaveLength(1);
    const history = await request(app).get(`/api/v1/audit-logs/${logs.body.data.items[0]._id}`).set(auth);
    expect(history.body.data.changes.fields).toEqual(expect.arrayContaining([
      { field: "status", before: "new", after: "in-progress" },
      { field: "notes", before: "", after: "Called client" },
    ]));

    const stats = await request(app).get("/api/v1/quote-requests/stats").set(auth);
    expect(stats.body.data.total).toBe(2);
    expect(stats.body.data.byStatus).toMatchObject({ new: 1, "in-progress": 1 });
  });

  it("paginates a combined newest-first lead list within the user's read permissions", async () => {
    const token = await loginAsAdmin();
    const dates = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(2026, 11, 10, 0, i)));
    await Promise.all([
      QuoteRequest.insertMany(dates.filter((_, i) => i % 3 === 0).map((createdAt) => ({ ...quotePayload, createdAt }))),
      ContactEnquiry.insertMany(dates.filter((_, i) => i % 3 === 1).map((createdAt) => ({
        name: "Contact sender", email: "contact@example.com", subject: "Contact subject", message: "Enquiry", createdAt,
      }))),
      SupportRequest.insertMany(dates.filter((_, i) => i % 3 === 2).map((createdAt) => ({
        name: "Support sender", email: "support@example.com", subject: "Support subject", description: "Help requested", createdAt,
      }))),
    ]);

    const url = "/api/v1/leads/recent";
    expect((await request(app).get(url)).status).toBe(401);
    const pages = await Promise.all([1, 2].map((page) => request(app).get(url).query({ page }).set("Authorization", `Bearer ${token}`)));
    expect(pages.map(({ status }) => status)).toEqual([200, 200]);
    expect(pages[0].body.data.meta).toEqual({ page: 1, limit: 10, totalPages: 2, total: 12 });
    expect(pages[0].body.data.items).toHaveLength(10);
    expect(pages[1].body.data.items).toHaveLength(2);

    const combined = pages.flatMap(({ body }) => body.data.items);
    expect(combined.map((item) => item.createdAt)).toEqual([...dates].reverse().map((date) => date.toISOString()));
    expect(combined[0]).toMatchObject({ name: "Support sender", headline: "Support subject", resource: "support-requests" });
    expect(combined[0]).not.toHaveProperty("email");

    const reader = signAccessToken({ sub: "reader", email: "reader@example.com", role: "viewer", permissions: ["contact-enquiries:read"] });
    const restricted = await request(app).get(url).set("Authorization", `Bearer ${reader}`);
    expect(restricted.body.data.meta.total).toBe(4);
    expect(restricted.body.data.items.map((item: { resource: string }) => item.resource)).toEqual(Array(4).fill("contact-enquiries"));
  });
});

describe("Public content reads", () => {
  it("hides drafts from the public but shows them to admins", async () => {
    const token = await loginAsAdmin();
    await portfolio.Model.create({ title: "Live Project", shortDescription: "x", status: "published" });
    await portfolio.Model.create({ title: "Secret Draft", shortDescription: "x", status: "draft" });

    const pub = await request(app).get("/api/v1/portfolio");
    expect(pub.body.data.items.map((p: { title: string }) => p.title)).toEqual(["Live Project"]);

    // Asking for drafts explicitly still only returns published records.
    const forcedDraft = await request(app).get("/api/v1/portfolio?status=draft");
    expect(forcedDraft.body.data.items.map((p: { title: string }) => p.title)).not.toContain("Secret Draft");

    const draftSlug = await request(app).get("/api/v1/portfolio/slug/secret-draft");
    expect(draftSlug.status).toBe(404);

    const admin = await request(app).get("/api/v1/portfolio").set({ Authorization: `Bearer ${token}` });
    expect(admin.body.data.items).toHaveLength(2);
  });
});
