import { z } from 'zod';
import { PREFERRED_WINDOWS } from './requests.js';
import { defineRoute } from './route.js';

export const RequestFormSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    enabled: z.boolean(),
    /** Public token; the hosted form lives at /portal/request/{token}. */
    token: z.string(),
    serviceCategoryId: z.uuid().nullable(),
    introText: z.string(),
    version: z.int(),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'RequestForm' });

export const CreateRequestFormSchema = z
  .object({
    name: z.string().trim().min(1).max(120).default('Website request form'),
    serviceCategoryId: z.uuid().nullable().default(null),
    introText: z.string().trim().max(1000).default(''),
  })
  .meta({ id: 'CreateRequestForm' });

export const UpdateRequestFormSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    enabled: z.boolean().optional(),
    serviceCategoryId: z.uuid().nullable().optional(),
    introText: z.string().trim().max(1000).optional(),
    /** Issue a new token; the old link stops working immediately. */
    rotateToken: z.boolean().optional(),
    version: z.int().min(1),
  })
  .meta({ id: 'UpdateRequestForm' });

export const PublicRequestFormSchema = z
  .object({
    organizationName: z.string(),
    introText: z.string(),
    logoUrl: z.string().nullable(),
  })
  .meta({ id: 'PublicRequestForm' });

const required = (message: string, max: number) => z.string().trim().min(1, message).max(max);

/** What a member of the public sends (REQ-004). Everything is validated as untrusted input. */
export const PublicRequestSubmissionSchema = z
  .object({
    name: required('Enter your name', 120),
    email: z
      .email('Enter a valid email address')
      .max(254)
      .transform((v) => v.toLowerCase()),
    phone: z
      .string()
      .trim()
      .max(40)
      .regex(/^[+()\d\s.\-x]*$/, 'Use digits, spaces and + ( ) - . only')
      .default(''),
    addressLine1: required('Enter the address where the work is needed', 200),
    city: required('Enter the town or city', 100),
    postalCode: z.string().trim().max(20).default(''),
    description: required('Tell us what you need', 5000),
    preferredDate: z.iso.date().nullable().default(null),
    preferredWindow: z.enum(PREFERRED_WINDOWS).default('any'),
    /**
     * CUS-004 / CRM-005: email updates about this request and later visits. Unticked records the
     * visitor's opt-out; ticked never overrides an opt-out they gave before.
     */
    serviceEmails: z.boolean().default(true),
    /** Honeypot: hidden from people, filled in by bots. Must be empty. */
    website: z.string().max(500).default(''),
  })
  .meta({ id: 'PublicRequestSubmission' });

export type RequestForm = z.infer<typeof RequestFormSchema>;
export type CreateRequestFormInput = z.output<typeof CreateRequestFormSchema>;
export type UpdateRequestFormInput = z.output<typeof UpdateRequestFormSchema>;
export type PublicRequestForm = z.infer<typeof PublicRequestFormSchema>;
export type PublicRequestSubmission = z.output<typeof PublicRequestSubmissionSchema>;

const manage = { kind: 'organization', permission: 'organization.settings.manage' } as const;
const tokenParams = z.object({ token: z.string().min(16).max(100) });

export const requestFormRoutes = {
  list: defineRoute({
    operationId: 'listRequestForms',
    method: 'get',
    path: '/request-forms',
    summary: 'Public request forms for this organization (REQ-004)',
    tags: ['Requests'],
    access: manage,
    responses: { 200: z.object({ data: z.array(RequestFormSchema) }) },
  }),
  create: defineRoute({
    operationId: 'createRequestForm',
    method: 'post',
    path: '/request-forms',
    summary: 'Create a public request form with a new token',
    tags: ['Requests'],
    access: manage,
    request: { body: CreateRequestFormSchema },
    responses: { 201: RequestFormSchema },
  }),
  update: defineRoute({
    operationId: 'updateRequestForm',
    method: 'patch',
    path: '/request-forms/{formId}',
    summary: 'Enable, disable, edit or rotate the token of a request form',
    tags: ['Requests'],
    access: manage,
    request: { params: z.object({ formId: z.uuid() }), body: UpdateRequestFormSchema },
    responses: { 200: RequestFormSchema },
    errors: [404, 409],
  }),
  publicGet: defineRoute({
    operationId: 'getPublicRequestForm',
    method: 'get',
    path: '/public/request-forms/{token}',
    summary: 'What the hosted form shows; 404 for unknown or disabled forms',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { params: tokenParams },
    responses: { 200: PublicRequestFormSchema },
    errors: [404],
  }),
  publicSubmit: defineRoute({
    operationId: 'submitPublicRequest',
    method: 'post',
    path: '/public/request-forms/{token}/requests',
    summary:
      'Submit a request from the public form; rate-limited, spam-filtered, creates the request in the form’s organization only',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { params: tokenParams, body: PublicRequestSubmissionSchema },
    responses: { 202: z.object({ received: z.literal(true) }) },
    errors: [404],
  }),
} as const;
