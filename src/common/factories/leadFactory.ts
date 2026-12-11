import { Router, Request, Response, NextFunction } from "express";
import { Model, Document } from "mongoose";
import { AnyZodObject, ZodEffects, z } from "zod";
import crypto from "crypto";
import { asyncHandler } from "../utils/asyncHandler";
import { ApiResponse } from "../utils/ApiResponse";
import { ApiError } from "../utils/ApiError";
import { getPagination, buildMeta } from "../utils/pagination";
import { authenticate } from "../middlewares/auth.middleware";
import { checkPermission } from "../middlewares/rbac.middleware";
import { validateBody } from "../middlewares/validate.middleware";
import { publicFormRateLimiter } from "../middlewares/rateLimiter.middleware";
import { auditLog, setAuditDetails } from "../middlewares/auditLogger.middleware";
import { DEFAULT_ROLES, Resource } from "../../config/constants";
import { env } from "../../config/env";
import { logger } from "../../config/logger";
import { sendEmail } from "../utils/sendEmail";
import { leadAdminEmail } from "../utils/leadAdminEmail";
import { leadConfirmationEmail } from "../utils/leadConfirmationEmail";
import { emailAddress, type LeadEmailResource } from "../utils/leadEmail";
import { LEAD_STATUSES } from "./leadFields";
import { nextLeadReferenceId, type LeadReferencePrefix } from "./leadReference";
import { Role } from "../../modules/roles/role.model";
import { User } from "../../modules/users/user.model";
import { settings } from "../../content/site";
import { notificationService } from "../../modules/notifications/notification.service";

// Shared shape for lead-capture modules: public form submits, admin manages a
// status lifecycle (contact-enquiries, quote-requests, support-requests).
export const leadStatusSchema = z.object({
  status: z.enum(LEAD_STATUSES),
});

export const leadUpdateSchema = z
  .object({
    status: z.enum(LEAD_STATUSES).optional(),
    notes: z.string().max(5000).optional(),
  })
  .refine((v) => v.status !== undefined || v.notes !== undefined, { message: "Nothing to update" });

interface LeadOptions {
  resource: LeadEmailResource;
  /** Form type in the reference ID, e.g. "Q" in THW-Q-202612001. */
  refPrefix: LeadReferencePrefix;
  /** Label used in admin notifications and emails, e.g. "quote request". */
  label: string;
  /** Fields searched by `?search=`. */
  searchableFields: string[];
  /** Name + email of the person who submitted, for notifications. */
  summarize: (doc: Record<string, unknown>) => { name: string; email: string; headline?: string };
}

function makeHoneypotReferenceId(prefix: LeadReferencePrefix) {
  const d = new Date();
  const date = `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(
    d.getUTCDate()
  ).padStart(2, "0")}`;
  const rand = crypto.randomBytes(3).toString("base64url").replace(/[-_]/g, "X").toUpperCase().slice(0, 4);
  return `TWH-${prefix}-${date}-${rand}`;
}

// Fields that only the server sets - never accepted from the public form.
const SERVER_ONLY = ["status", "notes", "referenceId", "meta", "honeypot", "pageUrl"];

export function createLeadService<T extends Document>(model: Model<T>, options: LeadOptions) {
  // Admins who can read this lead type get an in-app notification.
  async function recipients() {
    const roles = await Role.find({
      $or: [{ name: DEFAULT_ROLES.SUPER_ADMIN }, { permissions: `${options.resource}:read` }],
    }).select("_id");
    return User.find({ role: { $in: roles.map((r) => r._id) }, isActive: true }).select("_id");
  }

  async function emailNotifications(plain: Record<string, unknown>, name: string, email: string, dashboardPath: string) {
    const referenceId = String(plain.referenceId ?? "");
    const site = (await settings.get()) as {
      siteName?: string;
      notifications?: { leadsEmail?: string };
      contact?: { email?: string; phone?: string; whatsapp?: string };
    };
    const brand = site.siteName || "TheWebHero";
    const visitor = emailAddress(email);
    const admin = [env.LEADS_NOTIFY_EMAIL, site.notifications?.leadsEmail, site.contact?.email, env.SMTP_USER]
      .map(emailAddress).find(Boolean);
    const deliveries: Promise<void>[] = [];
    if (admin) {
      deliveries.push(sendEmail({
        to: admin,
        ...leadAdminEmail({
          resource: options.resource,
          title: `New ${options.label}`,
          brand,
          name,
          referenceId,
          replyTo: visitor,
          adminUrl: env.ADMIN_URL,
          dashboardPath,
          data: plain,
        }),
      }));
    }

    // Confirmation to the visitor, so they know the request arrived and how to reach us.
    if (visitor) {
      const contact = { ...site.contact, email: emailAddress(site.contact?.email) ?? admin };
      deliveries.push(sendEmail({
        to: visitor,
        ...leadConfirmationEmail({ resource: options.resource, name, referenceId, brand, contact }),
      }));
    }
    await Promise.all(deliveries);
  }

  async function notify(doc: T) {
    const plain = doc.toObject() as Record<string, unknown>;
    const { name, email, headline } = options.summarize(plain);
    const link = `/dashboard/${options.resource}?id=${encodeURIComponent(String(plain._id))}`;
    const message = `${name} (${email})${headline ? ` — ${headline}` : ""}`;
    const inApp = recipients().then((users) => Promise.all(
      users.map((u) => notificationService.notify(String(u._id), `New ${options.label}`, message, link))
    ));

    await Promise.all([inApp, emailNotifications(plain, name, email, link)]);
  }

  return {
    async create(data: Record<string, unknown>, meta: Record<string, string | undefined>): Promise<T> {
      const clean = { ...data };
      for (const key of SERVER_ONLY) delete clean[key];
      const referenceId = await nextLeadReferenceId(options.refPrefix);
      const doc = await model.create({ ...clean, meta, referenceId });

      // Notifications must never fail the visitor's submission.
      notify(doc).catch((err) => logger.error({ err }, `Lead notification failed for ${options.resource}`));
      return doc;
    },

    async getAll(req: Request) {
      const { page, limit, skip, sort } = getPagination(req);
      const filter: Record<string, unknown> = {};
      if (req.query.status) filter.status = req.query.status;

      const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
      if (search) {
        const safe = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        filter.$or = [...options.searchableFields, "referenceId"].map((f) => ({ [f]: { $regex: safe, $options: "i" } }));
      }

      const [items, total] = await Promise.all([
        model.find(filter).sort(sort).skip(skip).limit(limit),
        model.countDocuments(filter),
      ]);
      return { items, meta: buildMeta(total, page, limit) };
    },

    async stats() {
      const rows = await model.aggregate<{ _id: string; count: number }>([{ $group: { _id: "$status", count: { $sum: 1 } } }]);
      const byStatus = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<string, number>;
      for (const r of rows) byStatus[r._id] = r.count;
      const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
      return { total, byStatus };
    },

    async getById(id: string): Promise<T> {
      const doc = await model.findById(id);
      if (!doc) throw ApiError.notFound("Not found");
      return doc;
    },

    async update(id: string, data: { status?: string; notes?: string }) {
      const update = { ...data, updatedAt: new Date() };
      const doc = await model.findByIdAndUpdate(id, update, { runValidators: true, timestamps: false });
      if (!doc) throw ApiError.notFound("Not found");
      const before = doc.toObject();
      doc.set(update);
      return { before, doc };
    },

    async remove(id: string): Promise<T> {
      const doc = await model.findByIdAndDelete(id);
      if (!doc) throw ApiError.notFound("Not found");
      return doc;
    },
  };
}

export type LeadService<T extends Document> = ReturnType<typeof createLeadService<T>>;

export function createLeadController<T extends Document>(service: LeadService<T>) {
  return {
    create: asyncHandler(async (req: Request, res: Response) => {
      const doc = await service.create(req.body, {
        ip: req.ip,
        userAgent: req.get("user-agent")?.slice(0, 300),
        pageUrl: typeof req.body.pageUrl === "string" ? req.body.pageUrl : undefined,
        referrer: req.get("referer")?.slice(0, 500),
      });
      const referenceId = (doc as unknown as { referenceId: string }).referenceId;
      // Only the reference goes back to the public - never the stored record.
      res.status(201).json(new ApiResponse(201, { referenceId }, "Submitted successfully"));
    }),

    getAll: asyncHandler(async (req: Request, res: Response) => {
      const result = await service.getAll(req);
      res.status(200).json(new ApiResponse(200, result));
    }),

    stats: asyncHandler(async (_req: Request, res: Response) => {
      res.status(200).json(new ApiResponse(200, await service.stats()));
    }),

    getById: asyncHandler(async (req: Request, res: Response) => {
      const doc = await service.getById(req.params.id);
      res.status(200).json(new ApiResponse(200, doc));
    }),

    update: asyncHandler(async (req: Request, res: Response) => {
      const { before, doc } = await service.update(req.params.id, req.body);
      setAuditDetails(res, { before, after: doc.toObject() });
      res.status(200).json(new ApiResponse(200, doc, "Updated successfully"));
    }),

    remove: asyncHandler(async (req: Request, res: Response) => {
      const doc = await service.remove(req.params.id);
      setAuditDetails(res, { before: doc.toObject(), after: null });
      res.status(200).json(new ApiResponse(200, null, "Deleted successfully"));
    }),
  };
}

// Bots that fill the hidden honeypot get a normal-looking success response,
// but nothing is stored, notified, or reserved from the lead sequence.
const honeypotGuard = (prefix: LeadReferencePrefix) => (req: Request, res: Response, next: NextFunction) => {
  const trap = req.body?.honeypot;
  if (typeof trap === "string" && trap.trim() !== "") {
    logger.warn({ ip: req.ip }, "Lead honeypot triggered - submission dropped");
    res.status(201).json(new ApiResponse(201, { referenceId: makeHoneypotReferenceId(prefix) }, "Submitted successfully"));
    return;
  }
  next();
};

interface LeadRouterOptions {
  resource: Resource;
  refPrefix: LeadReferencePrefix;
  createSchema: AnyZodObject | ZodEffects<AnyZodObject>;
}

export function createLeadRouter<T extends Document>(
  controller: ReturnType<typeof createLeadController<T>>,
  { resource, refPrefix, createSchema }: LeadRouterOptions
) {
  const router = Router();

  // Public - anyone on the website can submit this form.
  router.post("/", publicFormRateLimiter, honeypotGuard(refPrefix), validateBody(createSchema), controller.create);

  // Admin-only management.
  router.get("/", authenticate, checkPermission(resource, "read"), controller.getAll);
  router.get("/stats", authenticate, checkPermission(resource, "read"), controller.stats);
  router.get("/:id", authenticate, checkPermission(resource, "read"), controller.getById);

  // Kept for backwards compatibility; PATCH /:id is the general update.
  router.put(
    "/:id/status",
    authenticate,
    checkPermission(resource, "update"),
    validateBody(leadStatusSchema),
    auditLog(resource, "update"),
    controller.update
  );

  router.patch(
    "/:id",
    authenticate,
    checkPermission(resource, "update"),
    validateBody(leadUpdateSchema),
    auditLog(resource, "update"),
    controller.update
  );

  router.delete(
    "/:id",
    authenticate,
    checkPermission(resource, "delete"),
    auditLog(resource, "delete"),
    controller.remove
  );

  return router;
}
