import { Router } from "express";
import type { PipelineStage } from "mongoose";
import { DEFAULT_ROLES } from "../../config/constants";
import { authenticate } from "../../common/middlewares/auth.middleware";
import { ApiResponse } from "../../common/utils/ApiResponse";
import { asyncHandler } from "../../common/utils/asyncHandler";
import { buildMeta } from "../../common/utils/pagination";
import { ContactEnquiry } from "./contact-enquiry/contactEnquiry.model";
import { QuoteRequest } from "./quote-request/quoteRequest.model";
import { SupportRequest } from "./support-request/supportRequest.model";

const PAGE_SIZE = 10;
const SOURCES = [
  { resource: "quote-requests", model: QuoteRequest, name: "$fullName", headline: "$service" },
  { resource: "contact-enquiries", model: ContactEnquiry, name: "$name", headline: "$subject" },
  { resource: "support-requests", model: SupportRequest, name: "$name", headline: "$subject" },
] as const;

type Source = (typeof SOURCES)[number];

function projectLead({ resource, name, headline }: Source): PipelineStage.Project {
  return {
    $project: {
      resource: { $literal: resource },
      name,
      headline,
      status: 1,
      createdAt: 1,
    },
  };
}

const router = Router();

router.get("/recent", authenticate, asyncHandler(async (req, res) => {
  const rawPage = typeof req.query.page === "string" ? Number(req.query.page) : 1;
  const page = Number.isSafeInteger(rawPage) && rawPage >= 1 && rawPage <= Number.MAX_SAFE_INTEGER / PAGE_SIZE ? rawPage : 1;
  const permitted = SOURCES.filter(({ resource }) =>
    req.user?.role === DEFAULT_ROLES.SUPER_ADMIN || req.user?.permissions?.includes(`${resource}:read`),
  );
  const [first, ...others] = permitted;
  if (!first) {
    res.json(new ApiResponse(200, { items: [], meta: buildMeta(0, page, PAGE_SIZE) }));
    return;
  }

  const pipeline: PipelineStage[] = [
    projectLead(first),
    ...others.map((source): PipelineStage.UnionWith => ({
      $unionWith: { coll: source.model.collection.name, pipeline: [projectLead(source)] },
    })),
    {
      $facet: {
        items: [
          { $sort: { createdAt: -1, _id: -1, resource: 1 } },
          { $skip: (page - 1) * PAGE_SIZE },
          { $limit: PAGE_SIZE },
        ],
        counts: [{ $count: "total" }],
      },
    },
  ];

  const [result] = await first.model.aggregate<{ items: unknown[]; counts: { total: number }[] }>(pipeline);
  res.json(new ApiResponse(200, {
    items: result?.items ?? [],
    meta: buildMeta(result?.counts[0]?.total ?? 0, page, PAGE_SIZE),
  }));
}));

export default router;
