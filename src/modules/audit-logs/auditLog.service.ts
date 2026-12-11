import { Request } from "express";
import { AuditLog } from "./auditLog.model";
import { getPagination, buildMeta } from "../../common/utils/pagination";
import { logger } from "../../config/logger";
import { DEFAULT_ROLES } from "../../config/constants";
import { ApiError } from "../../common/utils/ApiError";
import { isValidObjectId } from "mongoose";

interface RecordParams {
  req: Request;
  action: "create" | "update" | "delete" | "login" | "logout";
  resource: string;
  resourceId?: string;
  relatedRecordIds?: string[];
  changes?: Record<string, unknown>;
  userId?: string;
  userEmail?: string;
}

function dayStart(value: unknown): Date | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw ApiError.badRequest("Use YYYY-MM-DD for activity dates");
  }
  const utc = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(utc.getTime()) || utc.toISOString().slice(0, 10) !== value) {
    throw ApiError.badRequest("Enter a valid activity date");
  }
  return new Date(`${value}T00:00:00+05:30`);
}

export const auditLogService = {
  async record({
    req,
    action,
    resource,
    resourceId,
    relatedRecordIds,
    changes,
    userId,
    userEmail,
  }: RecordParams): Promise<void> {
    try {
      await AuditLog.create({
        user: userId ?? req.user?.sub ?? null,
        userEmail: userEmail ?? req.user?.email,
        action,
        resource,
        resourceId,
        relatedRecordIds,
        changes,
        ip: req.ip,
        userAgent: req.headers["user-agent"],
      });
    } catch (error) {
      // Audit logging must never break the main request flow.
      logger.error(error, "Failed to write audit log");
    }
  },

  async list(req: Request) {
    const { page, limit, skip, sort } = getPagination(req);
    const filter: Record<string, unknown> = {};
    if (typeof req.query.resource === "string" && req.query.resource) filter.resource = req.query.resource;
    if (typeof req.query.action === "string" && req.query.action) filter.action = req.query.action;
    if (typeof req.query.userId === "string" && isValidObjectId(req.query.userId)) filter.user = req.query.userId;
    const conditions: Record<string, unknown>[] = [];
    const recordId = req.query.resourceId;
    if (typeof recordId === "string" && recordId) {
      conditions.push({ $or: [{ resourceId: recordId }, { relatedRecordIds: recordId }] });
    }
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    if (search) {
      const pattern = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      conditions.push({
        $or: ["userEmail", "resourceId", "relatedRecordIds"].map((field) => ({ [field]: { $regex: pattern, $options: "i" } })),
      });
    }
    if (conditions.length) filter.$and = conditions;

    const from = dayStart(req.query.from);
    const through = dayStart(req.query.through);
    if (from && through && from > through) throw ApiError.badRequest("The end date must be on or after the start date");
    if (from || through) {
      filter.createdAt = {
        ...(from && { $gte: from }),
        ...(through && { $lt: new Date(through.getTime() + 86_400_000) }),
      };
    }

    const [items, total] = await Promise.all([
      AuditLog.find(filter).select("-changes").populate("user", "name email").sort({ ...sort, _id: -1 }).skip(skip).limit(limit),
      AuditLog.countDocuments(filter),
    ]);

    return { items, meta: buildMeta(total, page, limit) };
  },

  async detail(req: Request) {
    if (!isValidObjectId(req.params.id)) throw ApiError.notFound("Activity entry not found");
    const entry = await AuditLog.findById(req.params.id).populate("user", "name email").lean();
    if (!entry) throw ApiError.notFound("Activity entry not found");
    const canReadValues = req.user?.role === DEFAULT_ROLES.SUPER_ADMIN || req.user?.permissions?.includes(`${entry.resource}:read`);
    return canReadValues || !entry.changes ? entry : { ...entry, changes: undefined, valuesRestricted: true };
  },
};
