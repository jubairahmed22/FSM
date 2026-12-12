import { z } from 'zod';
import { DATE_FORMATS, TIME_FORMATS, VISIT_STATUSES } from '@fsm/domain';
import { defineRoute } from './route.js';

const Instant = z.iso.datetime({ offset: true });
const Money = z.string().regex(/^-?\d+(\.\d+)?$/);

/** What the portal's sign-in page shows for an organization whose portal is switched on. */
export const PortalInfoSchema = z
  .object({ organizationName: z.string(), logoUrl: z.string().nullable() })
  .meta({ id: 'PortalInfo' });

export const PortalSignInRequestSchema = z
  .object({
    email: z
      .email('Enter a valid email address')
      .max(254)
      .transform((v) => v.toLowerCase()),
  })
  .meta({ id: 'PortalSignInRequest' });

export const PortalVerifySchema = z
  .object({ token: z.string().min(16).max(100) })
  .meta({ id: 'PortalVerify' });

/** A new portal session. The web app keeps the token in an http-only cookie. */
export const PortalSessionSchema = z
  .object({ session: z.string(), expiresAt: Instant, organizationSlug: z.string() })
  .meta({ id: 'PortalSession' });

export const PortalSessionInputSchema = z
  .object({ session: z.string().min(16).max(100) })
  .meta({ id: 'PortalSessionInput' });

/**
 * CUS-005: everything the signed-in customer sees, all of it from their own customer record:
 * appointments to come and the service history (completed visits and issued invoices). No
 * internal notes, costs or staff details.
 */
export const PortalOverviewSchema = z
  .object({
    organization: z.object({
      name: z.string(),
      logoUrl: z.string().nullable(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      locale: z.string(),
      timezone: z.string(),
      dateFormat: z.enum(DATE_FORMATS),
      timeFormat: z.enum(TIME_FORMATS),
    }),
    customer: z.object({ name: z.string() }),
    signedInAs: z.string(),
    upcoming: z.array(
      z.object({
        id: z.uuid(),
        status: z.enum(VISIT_STATUSES),
        startAt: Instant,
        endAt: Instant,
        timezone: z.string(),
        job: z.object({ number: z.string(), title: z.string() }),
        location: z.object({ label: z.string() }),
      }),
    ),
    history: z.array(
      z.object({
        id: z.uuid(),
        completedAt: Instant,
        timezone: z.string(),
        job: z.object({ number: z.string(), title: z.string() }),
        location: z.object({ label: z.string() }),
      }),
    ),
    invoices: z.array(
      z.object({
        number: z.string(),
        title: z.string(),
        issuedOn: z.iso.date(),
        dueDate: z.iso.date().nullable(),
        currency: z.string(),
        total: Money,
        balance: Money,
      }),
    ),
  })
  .meta({ id: 'PortalOverview' });

export type PortalInfo = z.infer<typeof PortalInfoSchema>;
export type PortalSignInRequest = z.output<typeof PortalSignInRequestSchema>;
export type PortalSession = z.infer<typeof PortalSessionSchema>;
export type PortalOverview = z.infer<typeof PortalOverviewSchema>;

const slugParams = z.object({ slug: z.string().min(3).max(63) });
const portal = { kind: 'public' } as const;

export const portalRoutes = {
  info: defineRoute({
    operationId: 'getPortalInfo',
    method: 'get',
    path: '/public/portal/{slug}',
    summary: 'The portal sign-in page for an organization; 404 unless its portal is switched on',
    tags: ['Public'],
    access: portal,
    request: { params: slugParams },
    responses: { 200: PortalInfoSchema },
    errors: [404],
  }),
  requestSignIn: defineRoute({
    operationId: 'requestPortalSignIn',
    method: 'post',
    path: '/public/portal/{slug}/sign-in',
    summary:
      'Email a single-use sign-in link to an address on a customer record (CUS-005); the answer is the same whether or not the address is known',
    tags: ['Public'],
    access: portal,
    request: { params: slugParams, body: PortalSignInRequestSchema },
    responses: { 202: z.object({ sent: z.literal(true) }) },
    errors: [404],
  }),
  verify: defineRoute({
    operationId: 'verifyPortalSignIn',
    method: 'post',
    path: '/public/portal/sessions',
    summary: 'Exchange a sign-in link for a portal session; each link works once, for 20 minutes',
    tags: ['Public'],
    access: portal,
    request: { body: PortalVerifySchema },
    responses: { 201: PortalSessionSchema },
    errors: [404],
  }),
  overview: defineRoute({
    operationId: 'getPortalOverview',
    method: 'post',
    path: '/public/portal/overview',
    summary:
      'The signed-in customer’s appointments and service history; 401 without a live session',
    tags: ['Public'],
    access: portal,
    request: { body: PortalSessionInputSchema },
    responses: { 200: PortalOverviewSchema },
  }),
  signOut: defineRoute({
    operationId: 'signOutOfPortal',
    method: 'post',
    path: '/public/portal/sign-out',
    summary: 'End a portal session',
    tags: ['Public'],
    access: portal,
    request: { body: PortalSessionInputSchema },
    responses: { 204: null },
  }),
} as const;
