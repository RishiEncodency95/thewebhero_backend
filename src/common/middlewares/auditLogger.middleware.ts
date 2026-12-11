import { NextFunction, Request, Response } from "express";
import { isDeepStrictEqual } from "node:util";
import { auditLogService } from "../../modules/audit-logs/auditLog.service";
import { logger } from "../../config/logger";

type MutationAction = "create" | "update" | "delete";
type Details = { before: unknown; after: unknown; resourceId?: string; relatedRecordIds?: string[]; operation?: string };
type SnapshotReader = (req: Request) => PromiseLike<unknown>;
type FieldChange = { field: string; before?: unknown; after?: unknown };

const INTERNAL_FIELDS = new Set(["_id", "id", "__v", "key", "createdAt", "updatedAt", "tokenVersion"]);
const SECRET_FIELD = /password|passwd|secret|token|api.?key|authorization|cookie/i;

function sanitize(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  // Normalize stored ObjectIds, dates and Mongoose docs before comparison.
  return JSON.parse(JSON.stringify(value, (key, field) =>
    INTERNAL_FIELDS.has(key) || SECRET_FIELD.test(key) ? undefined : field,
  ));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function diff(before: unknown, after: unknown, path = ""): FieldChange[] {
  if (isDeepStrictEqual(before, after)) return [];
  if ((isRecord(before) && isRecord(after)) || (!path && (isRecord(before) || isRecord(after)))) {
    const old = isRecord(before) ? before : {};
    const next = isRecord(after) ? after : {};
    return [...new Set([...Object.keys(old), ...Object.keys(next)])].flatMap((key) =>
      diff(Object.hasOwn(old, key) ? old[key] : undefined, Object.hasOwn(next, key) ? next[key] : undefined, path ? `${path}.${key}` : key),
    );
  }
  return [{ field: path || "Record", before, after }];
}

/** Prefer the stored values already captured by the mutation handler. */
export function setAuditDetails(res: Response, details: Details) {
  res.locals.auditDetails = details;
}

export async function recordAuditChange(req: Request, resource: string, action: MutationAction, details: Details) {
  try {
    const { before, after, resourceId, relatedRecordIds, operation } = details;
    const fields = before !== undefined && after !== undefined ? diff(sanitize(before), sanitize(after)) : undefined;
    await auditLogService.record({
      req, action, resource, resourceId, relatedRecordIds,
      changes: fields || operation ? { fields, operation } : undefined,
    });
  } catch (error) {
    logger.error(error, "Failed to prepare audit details");
  }
}

async function readSnapshot(read: SnapshotReader, req: Request): Promise<unknown> {
  try {
    return await read(req);
  } catch (error) {
    logger.error(error, "Failed to read audit snapshot");
    return undefined;
  }
}

/** Write the activity entry before returning a successful mutation response. */
export const auditLog = (resource: string | ((req: Request) => string), action: MutationAction, read?: SnapshotReader) => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const before = read && action !== "create" ? await readSnapshot(read, req) : undefined;
    const originalJson = res.json.bind(res);

    res.json = (body: unknown) => {
      if (res.statusCode >= 400) return originalJson(body);

      void (async () => {
        try {
          const data = (body as { data?: { _id?: unknown; id?: unknown } })?.data;
          const details = res.locals.auditDetails as Details | undefined;
          const resourceId = details?.resourceId ?? data?._id ?? data?.id ?? req.params.id;
          const old = details ? details.before : action === "create" ? null : before;
          const after = details ? details.after : action === "delete" ? null : read && action === "update" ? await readSnapshot(read, req) : data;
          await recordAuditChange(req, typeof resource === "string" ? resource : resource(req), action, {
            before: old,
            after,
            resourceId: resourceId == null ? undefined : String(resourceId),
            relatedRecordIds: details?.relatedRecordIds,
            operation: details?.operation,
          });
        } catch (error) {
          logger.error(error, "Failed to prepare audit details");
        } finally {
          originalJson(body);
        }
      })();
      return res;
    };

    next();
  };
};
