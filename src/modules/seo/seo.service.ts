import slugify from "slugify";
import { ApiError } from "../../common/utils/ApiError";
import { isExcludedPortfolioPath } from "../../cms/portfolioSeo";
import { contentRegistry, ContentTypeDefinition } from "../../cms/registry";
import { revalidateFrontend } from "../../cms/revalidate";
import { generateSeoSuggestion } from "./seo.provider";
import { seoProblems } from "./seo.score";
import { SeoContext } from "./seo.types";

type Doc = Record<string, unknown>;
const PROJECT_EXCLUDED_MESSAGE = "This project is excluded from SEO";

// Fields that usually hold a content type's meaningful body text, in order of preference.
const BODY_FIELDS = ["shortDescription", "excerpt", "subtitle", "description", "overview", "intro", "problemStatement", "content", "bio", "story"];

function seoDefinition(resource: string): ContentTypeDefinition {
  const def = contentRegistry.get(resource);
  if (!def || def.kind !== "collection" || def.fields.seo?.type !== "seo") {
    throw ApiError.badRequest(`SEO generation is not supported for "${resource}"`);
  }
  return def;
}

function contextFor(def: ContentTypeDefinition, doc: Doc): SeoContext {
  const body = BODY_FIELDS.map((k) => doc[k])
    .filter((v): v is string => typeof v === "string" && v.trim() !== "")
    .join("\n\n");
  const slug = def.slugField && typeof doc[def.slugField] === "string" ? (doc[def.slugField] as string) : undefined;
  return {
    title: String(doc[def.titleField] ?? ""),
    body: body || String((doc.seo as Doc | undefined)?.description ?? ""),
    slug,
    path: def.publicPath?.(doc) ?? (typeof doc.path === "string" ? doc.path : undefined),
    pageType: def.label,
    location: def.resource === "locations" ? `${String(doc.name)} (${doc.type === "city" ? "city or area" : "country"})` : undefined,
  };
}

/** Score inputs for a record, matching what the admin's SEO Center measures. */
export function scoreInputs(def: ContentTypeDefinition, doc: Doc) {
  const slug = def.slugField && typeof doc[def.slugField] === "string" ? (doc[def.slugField] as string) : undefined;
  return {
    seo: (doc.seo ?? {}) as { title?: string; description?: string; focusKeyword?: string; noindex?: boolean },
    title: String(doc[def.titleField] ?? ""),
    summary: def.summaryField ? String(doc[def.summaryField] ?? "") : "",
    slug,
  };
}

export function isSeoExcludedRecord(def: ContentTypeDefinition, doc: Doc): boolean {
  return isExcludedPortfolioPath(def.publicPath?.(doc) ?? (typeof doc.path === "string" ? doc.path : undefined));
}

export const seoService = {
  /** Suggest SEO for a saved record of any content type that has an SEO block. */
  async generateForRecord(resource: string, id: string) {
    const def = seoDefinition(resource);
    const doc = await def.model.findById(id).lean<Doc>();
    if (!doc) throw ApiError.notFound("Content not found");
    if (isSeoExcludedRecord(def, doc)) throw ApiError.badRequest(PROJECT_EXCLUDED_MESSAGE);
    return generateSeoSuggestion(contextFor(def, doc));
  },

  /** Suggest SEO from text the editor is still writing (works before the first save). */
  async suggest(input: { title: string; content?: string; slug?: string; path?: string; pageType?: string }) {
    if (!input.title.trim()) throw ApiError.badRequest("A title is needed to generate SEO");
    const projectPath = input.pageType === "portfolio"
      ? `/portfolio/${input.slug?.trim() || slugify(input.title, { lower: true, strict: true })}`
      : undefined;
    if (isExcludedPortfolioPath(input.path) || isExcludedPortfolioPath(projectPath)) {
      throw ApiError.badRequest(PROJECT_EXCLUDED_MESSAGE);
    }
    return generateSeoSuggestion({ title: input.title, body: input.content ?? "", slug: input.slug || undefined, path: input.path, pageType: input.pageType });
  },

  /**
   * Writes AI SEO into a record and saves it. Keeps the editor's share image,
   * canonical, robots and structured data. Returns the remaining problems.
   */
  async optimizeRecord(resource: string, id: string, { force = false } = {}) {
    const def = seoDefinition(resource);
    const doc = await def.model.findById(id);
    if (!doc) throw ApiError.notFound("Content not found");
    const data = doc.toObject() as Doc;
    if (isSeoExcludedRecord(def, data)) return { changed: false, problems: [PROJECT_EXCLUDED_MESSAGE], seo: data.seo };

    const input = scoreInputs(def, data);
    const before = seoProblems(input);
    if (input.seo.noindex || (!before.length && !force)) {
      return { changed: false, problems: before, seo: data.seo };
    }

    const s = await generateSeoSuggestion(contextFor(def, data));
    const seo = {
      ...((data.seo as Doc) ?? {}),
      title: s.seoTitle,
      description: s.seoDescription,
      focusKeyword: s.focusKeyword,
      keywords: s.keywords,
      ogImageAlt: ((data.seo as Doc)?.ogImageAlt as string) || s.ogImageAlt,
    };
    const problems = [...new Set([...s.problems, ...seoProblems({ ...input, seo })])];
    if (problems.length) throw ApiError.badRequest(`SEO suggestion needs review: ${problems.join("; ")}`);
    const result = await def.model.updateOne(
      { _id: doc._id, updatedAt: data.updatedAt ?? { $exists: false } },
      { $set: { seo } },
      { runValidators: true },
    );
    if (!result.matchedCount) throw ApiError.conflict("This page changed while SEO was being generated. Run the optimizer again.");

    const slug = def.slugField ? data[def.slugField] : undefined;
    revalidateFrontend(["sitemap", def.resource, ...(slug ? [`${def.resource}:${slug}`] : [])]);
    return { changed: true, problems: [], seo };
  },
};
