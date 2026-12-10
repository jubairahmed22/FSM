import { z } from 'zod';
import { ProblemSchema } from './problem.js';
import type { RouteContract } from './route.js';

type JsonSchema = Record<string, unknown>;

const STATUS_TEXT: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  400: 'Bad request',
  401: 'Not authenticated',
  403: 'Not permitted',
  404: 'Not found',
  409: 'Conflict with current state',
  412: 'Precondition failed (stale If-Match)',
  422: 'Validation failed',
  429: 'Rate limited',
  500: 'Unexpected error',
  503: 'Service unavailable',
};

function schemaRef(
  schema: z.ZodType,
  io: 'input' | 'output',
  components: Record<string, JsonSchema>,
) {
  const json = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    io,
    unrepresentable: 'any',
  }) as JsonSchema;
  delete json.$schema;
  const id = z.globalRegistry.get(schema)?.id;
  if (!id) return json;
  components[id] = json;
  return { $ref: `#/components/schemas/${id}` };
}

function parameters(route: RouteContract) {
  const result: JsonSchema[] = [];
  for (const location of ['params', 'query'] as const) {
    const schema = route.request?.[location];
    if (!schema) continue;
    const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as {
      properties?: Record<string, JsonSchema>;
      required?: string[];
    };
    for (const [name, property] of Object.entries(json.properties ?? {})) {
      result.push({
        name,
        in: location === 'params' ? 'path' : 'query',
        required: location === 'params' || (json.required ?? []).includes(name),
        schema: property,
      });
    }
  }
  if (route.access.kind === 'organization') {
    result.push({
      name: 'X-Organization-Id',
      in: 'header',
      required: true,
      description:
        'Organization to act in. Access comes from your membership, never from this header alone.',
      schema: { type: 'string', format: 'uuid' },
    });
  }
  if (route.idempotent) {
    result.push({
      name: 'Idempotency-Key',
      in: 'header',
      required: true,
      schema: { type: 'string', minLength: 8, maxLength: 255 },
    });
  }
  return result;
}

/** Builds an OpenAPI 3.1 document from route contracts (PRD 9.1). Output is deterministic. */
export function buildOpenApiDocument(routes: readonly RouteContract[], version = '0.1.0') {
  const components: Record<string, JsonSchema> = {};
  const problemRef = schemaRef(ProblemSchema, 'output', components);
  const problem = (status: number) => ({
    description: STATUS_TEXT[status] ?? 'Error',
    content: { 'application/problem+json': { schema: problemRef } },
  });

  const paths: Record<string, Record<string, unknown>> = {};
  for (const route of [...routes].sort((a, b) => a.path.localeCompare(b.path))) {
    const responses: Record<string, unknown> = {};
    for (const [status, schema] of Object.entries(route.responses)) {
      responses[status] = schema
        ? {
            description: STATUS_TEXT[Number(status)],
            content: {
              [route.produces ?? 'application/json']: {
                schema: schemaRef(schema, 'output', components),
              },
            },
          }
        : { description: STATUS_TEXT[Number(status)] };
    }
    const errorStatuses = new Set<number>([429, 500, ...(route.errors ?? [])]);
    if (route.request) errorStatuses.add(422);
    if (route.access.kind !== 'public') errorStatuses.add(401);
    if (route.access.kind === 'organization') [403, 404].forEach((s) => errorStatuses.add(s));
    for (const status of [...errorStatuses].sort((a, b) => a - b))
      responses[String(status)] = problem(status);

    const operation: Record<string, unknown> = {
      operationId: route.operationId,
      summary: route.summary,
      tags: route.tags,
      parameters: parameters(route),
      responses,
      security: route.access.kind === 'public' ? [] : [{ session: [] }],
      'x-access': route.access.kind,
      'x-permission':
        route.access.kind === 'organization' ? (route.access.permission ?? null) : null,
    };
    if (route.access.kind === 'organization' && route.access.anyPermission) {
      operation['x-any-permission'] = route.access.anyPermission;
    }
    if (route.request?.body) {
      operation.requestBody = {
        required: true,
        content: {
          'application/json': { schema: schemaRef(route.request.body, 'input', components) },
        },
      };
    }
    (paths[route.path] ??= {})[route.method] = operation;
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'FSM API',
      version,
      description: 'Field Service Management platform API. All paths are relative to /api/v1.',
    },
    servers: [{ url: '/api/v1' }],
    paths,
    components: {
      schemas: Object.fromEntries(
        Object.entries(components).sort(([a], [b]) => a.localeCompare(b)),
      ),
      securitySchemes: {
        session: { type: 'apiKey', in: 'cookie', name: 'fsm.session_token' },
      },
    },
  };
}
