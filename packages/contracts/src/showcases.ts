import { z } from 'zod';
import {
  normalizeEmbedOrigin,
  PORTFOLIO_EMBED_ORIGINS_MAX,
  PORTFOLIO_HEADLINE_MAX,
  PORTFOLIO_INTRO_MAX,
  SHOWCASE_CAPTION_MAX,
  SHOWCASE_CATEGORY_MAX,
  SHOWCASE_CONSENT_METHODS,
  SHOWCASE_CONSENT_NOTE_MAX,
  SHOWCASE_CONSENT_STATUSES,
  SHOWCASE_DESCRIPTION_MAX,
  SHOWCASE_LOCATION_DISPLAYS,
  SHOWCASE_STATUSES,
  SHOWCASE_TITLE_MAX,
} from '@fsm/domain';
import { defineRoute } from './route.js';

/**
 * Showcases (VIS-029, PRD v1.1 C.5.9): curated public pages of a project's photos. Only
 * approved items of a showcase with recorded customer consent are published, location is
 * hidden by default, and search engines index a page only when the business chooses.
 */
const Instant = z.iso.datetime({ offset: true });
const Person = z.object({ id: z.uuid(), name: z.string() });

const Photo = z.object({
  mediaId: z.uuid(),
  /** A short-lived URL of the internal preview, for the editor only. */
  thumbnailUrl: z.string().nullable(),
  /** False when the photo was archived or its blurred copy is not ready. */
  ready: z.boolean(),
});

export const ShowcaseItemSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(['photo', 'pair']),
    /** The photo, or the "before" photo of a pair. */
    photo: Photo,
    /** The "after" photo of a pair. */
    pairedPhoto: Photo.nullable(),
    comparisonId: z.uuid().nullable(),
    caption: z.string(),
    position: z.int(),
    approvedBy: Person.nullable(),
    approvedAt: Instant.nullable(),
  })
  .meta({ id: 'ShowcaseItem' });

const Consent = z.object({
  status: z.enum(SHOWCASE_CONSENT_STATUSES),
  method: z.enum(SHOWCASE_CONSENT_METHODS).nullable(),
  note: z.string(),
  recordedAt: Instant.nullable(),
  recordedBy: Person.nullable(),
});

export const ShowcaseSummarySchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    project: z.object({ id: z.uuid(), name: z.string() }),
    status: z.enum(SHOWCASE_STATUSES),
    consentStatus: z.enum(SHOWCASE_CONSENT_STATUSES),
    itemCount: z.int(),
    approvedCount: z.int(),
    /** The path of the public page; it answers only while the showcase is published. */
    publicPath: z.string(),
    /** Listed on the organization's portfolio while published. */
    inPortfolio: z.boolean(),
    publishedAt: Instant.nullable(),
    archived: z.boolean(),
    updatedAt: Instant,
    version: z.int(),
  })
  .meta({ id: 'ShowcaseSummary' });

export const ShowcaseSchema = ShowcaseSummarySchema.extend({
  description: z.string(),
  serviceCategory: z.string(),
  locationDisplay: z.enum(SHOWCASE_LOCATION_DISPLAYS),
  /** What the public page shows as the place, if anything. */
  place: z.string().nullable(),
  indexable: z.boolean(),
  consent: Consent,
  /** Why publishing would be refused now, or null when it would succeed. */
  publishBlocker: z.string().nullable(),
  items: z.array(ShowcaseItemSchema),
}).meta({ id: 'Showcase' });

const text = (max: number) => z.string().trim().max(max);

export const CreateShowcaseSchema = z
  .object({
    projectId: z.uuid(),
    title: text(SHOWCASE_TITLE_MAX).min(1, 'Enter a title'),
    description: text(SHOWCASE_DESCRIPTION_MAX).default(''),
    serviceCategory: text(SHOWCASE_CATEGORY_MAX).default(''),
    locationDisplay: z.enum(SHOWCASE_LOCATION_DISPLAYS).default('hidden'),
  })
  .meta({ id: 'CreateShowcase' });

export const UpdateShowcaseSchema = z
  .object({
    title: text(SHOWCASE_TITLE_MAX).min(1, 'Enter a title'),
    description: text(SHOWCASE_DESCRIPTION_MAX),
    serviceCategory: text(SHOWCASE_CATEGORY_MAX),
    locationDisplay: z.enum(SHOWCASE_LOCATION_DISPLAYS),
    /** Changing this needs `showcase.publish`. */
    indexable: z.boolean(),
    /** Changing this needs `showcase.publish`. */
    inPortfolio: z.boolean(),
    /** Archiving unpublishes. */
    archived: z.boolean(),
    version: z.int().min(1),
  })
  .partial()
  .required({ version: true })
  .meta({ id: 'UpdateShowcase' });

export const RecordShowcaseConsentSchema = z
  .object({
    status: z.enum(['granted', 'declined', 'withdrawn']),
    method: z.enum(SHOWCASE_CONSENT_METHODS),
    note: text(SHOWCASE_CONSENT_NOTE_MAX).default(''),
    version: z.int().min(1),
  })
  .meta({ id: 'RecordShowcaseConsent' });

export const AddShowcaseItemSchema = z
  .object({
    mediaId: z.uuid().optional(),
    comparisonId: z.uuid().optional(),
    caption: text(SHOWCASE_CAPTION_MAX).default(''),
  })
  .refine((v) => (v.mediaId === undefined) !== (v.comparisonId === undefined), {
    message: 'Choose a photo or a before/after pair',
    path: ['mediaId'],
  })
  .meta({ id: 'AddShowcaseItem' });

export const UpdateShowcaseItemSchema = z
  .object({
    caption: text(SHOWCASE_CAPTION_MAX),
    /** Needs `showcase.publish`. A caption edit by anyone else clears the approval. */
    approved: z.boolean(),
    /** Move to this 0-based place in the list. */
    position: z.int().min(0),
  })
  .partial()
  .meta({ id: 'UpdateShowcaseItem' });

export const ShowcaseVersionSchema = z.object({ version: z.int().min(1) });

export const ShowcaseListQuerySchema = z.object({
  projectId: z.uuid().optional(),
  state: z.enum(['active', 'archived', 'all']).default('active'),
});

export const PublicShowcaseLookupSchema = z.object({ token: z.string().min(10).max(100) });

export const PublicShowcaseSchema = z
  .object({
    title: z.string(),
    description: z.string(),
    serviceCategory: z.string(),
    place: z.string().nullable(),
    indexable: z.boolean(),
    publishedAt: Instant,
    business: z.object({
      name: z.string(),
      logoUrl: z.string().nullable(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
    }),
    items: z.array(
      z.object({
        kind: z.enum(['photo', 'pair']),
        caption: z.string(),
        image: z.object({ url: z.string(), width: z.int().nullable(), height: z.int().nullable() }),
        pairedImage: z
          .object({ url: z.string(), width: z.int().nullable(), height: z.int().nullable() })
          .nullable(),
      }),
    ),
  })
  .meta({ id: 'PublicShowcase' });

export type ShowcaseItem = z.infer<typeof ShowcaseItemSchema>;
export type ShowcaseSummary = z.infer<typeof ShowcaseSummarySchema>;
export type Showcase = z.infer<typeof ShowcaseSchema>;
export type CreateShowcaseInput = z.output<typeof CreateShowcaseSchema>;
export type UpdateShowcaseInput = z.output<typeof UpdateShowcaseSchema>;
export type RecordShowcaseConsentInput = z.output<typeof RecordShowcaseConsentSchema>;
export type AddShowcaseItemInput = z.output<typeof AddShowcaseItemSchema>;
export type UpdateShowcaseItemInput = z.output<typeof UpdateShowcaseItemSchema>;
export type ShowcaseListQuery = z.output<typeof ShowcaseListQuerySchema>;
export type PublicShowcase = z.infer<typeof PublicShowcaseSchema>;

// ---- Portfolio -------------------------------------------------------------------------------

const PublicImage = z.object({
  url: z.string(),
  width: z.int().nullable(),
  height: z.int().nullable(),
});

export const PortfolioSchema = z
  .object({
    enabled: z.boolean(),
    headline: z.string(),
    intro: z.string(),
    indexable: z.boolean(),
    /** Sites allowed to frame the embeddable gallery. */
    embedOrigins: z.array(z.string()),
    /** Null until the portfolio is first saved. */
    publicPath: z.string().nullable(),
    embedPath: z.string().nullable(),
    /** Published showcases chosen for the portfolio, which is what it lists. */
    listedCount: z.int(),
    updatedAt: Instant.nullable(),
    /** 0 until the portfolio is first saved. */
    version: z.int(),
  })
  .meta({ id: 'Portfolio' });

export const UpdatePortfolioSchema = z
  .object({
    enabled: z.boolean(),
    headline: text(PORTFOLIO_HEADLINE_MAX),
    intro: text(PORTFOLIO_INTRO_MAX),
    indexable: z.boolean(),
    embedOrigins: z
      .array(z.string().max(300))
      .max(PORTFOLIO_EMBED_ORIGINS_MAX, `Add at most ${PORTFOLIO_EMBED_ORIGINS_MAX} sites`)
      .transform((list, ctx) => {
        const out: string[] = [];
        for (const entry of list) {
          if (!entry.trim()) continue;
          const origin = normalizeEmbedOrigin(entry);
          if (!origin) {
            ctx.addIssue({
              code: 'custom',
              message: `“${entry.trim().slice(0, 80)}” is not a website address like https://example.com`,
            });
            return z.NEVER;
          }
          if (!out.includes(origin)) out.push(origin);
        }
        return out;
      }),
    /** 0 when saving the portfolio for the first time. */
    version: z.int().min(0),
  })
  .partial()
  .required({ version: true })
  .meta({ id: 'UpdatePortfolio' });

export const RotatePortfolioLinkSchema = z
  .object({ version: z.int().min(1) })
  .meta({ id: 'RotatePortfolioLink' });

export const PublicPortfolioSchema = z
  .object({
    headline: z.string(),
    intro: z.string(),
    indexable: z.boolean(),
    /** Sites allowed to frame the embeddable gallery; the web app turns this into a policy. */
    embedOrigins: z.array(z.string()),
    business: z.object({
      name: z.string(),
      logoUrl: z.string().nullable(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
    }),
    showcases: z.array(
      z.object({
        title: z.string(),
        serviceCategory: z.string(),
        place: z.string().nullable(),
        publishedAt: Instant,
        /** The showcase's own public page. */
        path: z.string(),
        cover: PublicImage,
        photoCount: z.int(),
      }),
    ),
  })
  .meta({ id: 'PublicPortfolio' });

export type Portfolio = z.infer<typeof PortfolioSchema>;
export type UpdatePortfolioInput = z.output<typeof UpdatePortfolioSchema>;
export type PublicPortfolio = z.infer<typeof PublicPortfolioSchema>;

const read = {
  kind: 'organization',
  anyPermission: ['showcase.manage', 'showcase.publish'],
} as const;
const manage = { kind: 'organization', permission: 'showcase.manage' } as const;
const publish = { kind: 'organization', permission: 'showcase.publish' } as const;
const showcaseParams = z.object({ showcaseId: z.uuid() });
const itemParams = z.object({ showcaseId: z.uuid(), itemId: z.uuid() });
const detail = { 200: ShowcaseSchema };

export const showcaseRoutes = {
  list: defineRoute({
    operationId: 'listShowcases',
    method: 'get',
    path: '/showcases',
    summary: 'Showcases, optionally of one project (VIS-029)',
    tags: ['Showcases'],
    access: read,
    request: { query: ShowcaseListQuerySchema },
    responses: { 200: z.object({ data: z.array(ShowcaseSummarySchema) }) },
  }),
  create: defineRoute({
    operationId: 'createShowcase',
    method: 'post',
    path: '/showcases',
    summary: 'Start a draft showcase for a project',
    tags: ['Showcases'],
    access: manage,
    request: { body: CreateShowcaseSchema },
    responses: { 201: ShowcaseSchema },
    errors: [404],
  }),
  get: defineRoute({
    operationId: 'getShowcase',
    method: 'get',
    path: '/showcases/{showcaseId}',
    summary: 'A showcase with its items, consent and what blocks publishing',
    tags: ['Showcases'],
    access: read,
    request: { params: showcaseParams },
    responses: detail,
    errors: [404],
  }),
  update: defineRoute({
    operationId: 'updateShowcase',
    method: 'patch',
    path: '/showcases/{showcaseId}',
    summary: 'Edit details, choose whether search engines may index it, archive or restore',
    tags: ['Showcases'],
    access: manage,
    request: { params: showcaseParams, body: UpdateShowcaseSchema },
    responses: detail,
    errors: [404, 409],
  }),
  recordConsent: defineRoute({
    operationId: 'recordShowcaseConsent',
    method: 'put',
    path: '/showcases/{showcaseId}/consent',
    summary: 'Record the customer’s consent decision; declining or withdrawing unpublishes',
    tags: ['Showcases'],
    access: publish,
    request: { params: showcaseParams, body: RecordShowcaseConsentSchema },
    responses: detail,
    errors: [404, 409],
  }),
  addItem: defineRoute({
    operationId: 'addShowcaseItem',
    method: 'post',
    path: '/showcases/{showcaseId}/items',
    summary: 'Add a ready photo or a before/after pair of the project; it starts unapproved',
    tags: ['Showcases'],
    access: manage,
    request: { params: showcaseParams, body: AddShowcaseItemSchema },
    responses: { 201: ShowcaseSchema },
    errors: [404, 409],
  }),
  updateItem: defineRoute({
    operationId: 'updateShowcaseItem',
    method: 'patch',
    path: '/showcases/{showcaseId}/items/{itemId}',
    summary: 'Change an item’s caption or place, or approve it for the public page',
    tags: ['Showcases'],
    access: manage,
    request: { params: itemParams, body: UpdateShowcaseItemSchema },
    responses: detail,
    errors: [404, 409],
  }),
  removeItem: defineRoute({
    operationId: 'removeShowcaseItem',
    method: 'delete',
    path: '/showcases/{showcaseId}/items/{itemId}',
    summary: 'Take an item out of the showcase',
    tags: ['Showcases'],
    access: manage,
    request: { params: itemParams },
    responses: detail,
    errors: [404],
  }),
  publish: defineRoute({
    operationId: 'publishShowcase',
    method: 'post',
    path: '/showcases/{showcaseId}/publish',
    summary: 'Publish the approved items; needs consent and, for a job, a completed job',
    tags: ['Showcases'],
    access: publish,
    request: { params: showcaseParams, body: ShowcaseVersionSchema },
    responses: detail,
    errors: [404, 409],
  }),
  unpublish: defineRoute({
    operationId: 'unpublishShowcase',
    method: 'post',
    path: '/showcases/{showcaseId}/unpublish',
    summary: 'Take the public page down',
    tags: ['Showcases'],
    access: publish,
    request: { params: showcaseParams, body: ShowcaseVersionSchema },
    responses: detail,
    errors: [404, 409],
  }),
  publicView: defineRoute({
    operationId: 'viewPublicShowcase',
    method: 'post',
    path: '/public/showcases/view',
    summary: 'A published showcase: approved items only, with blurred copies where blurred',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: PublicShowcaseLookupSchema },
    responses: { 200: PublicShowcaseSchema },
    errors: [404],
  }),
  getPortfolio: defineRoute({
    operationId: 'getPortfolio',
    method: 'get',
    path: '/portfolio',
    summary: 'The organization’s public portfolio settings (VIS-029)',
    tags: ['Showcases'],
    access: read,
    responses: { 200: PortfolioSchema },
  }),
  updatePortfolio: defineRoute({
    operationId: 'updatePortfolio',
    method: 'put',
    path: '/portfolio',
    summary: 'Turn the portfolio on or off and change its text, listing and embed sites',
    tags: ['Showcases'],
    access: publish,
    request: { body: UpdatePortfolioSchema },
    responses: { 200: PortfolioSchema },
    errors: [409],
  }),
  rotatePortfolioLink: defineRoute({
    operationId: 'rotatePortfolioLink',
    method: 'post',
    path: '/portfolio/rotate-link',
    summary: 'Replace the portfolio link; the old link and embeds stop working',
    tags: ['Showcases'],
    access: publish,
    request: { body: RotatePortfolioLinkSchema },
    responses: { 200: PortfolioSchema },
    errors: [404, 409],
  }),
  publicPortfolio: defineRoute({
    operationId: 'viewPublicPortfolio',
    method: 'post',
    path: '/public/portfolios/view',
    summary: 'A switched-on portfolio: published, chosen showcases with their cover photo',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: PublicShowcaseLookupSchema },
    responses: { 200: PublicPortfolioSchema },
    errors: [404],
  }),
};
