import { Controller, Get, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildOpenApiDocument, defineRoute, ROUTES } from '@fsm/contracts';
import { Contract } from '../src/common/contract.js';
import { Input } from '../src/common/contract.interceptor.js';
import { createTestApp } from './helpers.js';

// Throwaway routes that exercise the framework behaviour of every future endpoint.
const testRoutes = {
  echo: defineRoute({
    operationId: 'testEcho',
    method: 'post',
    path: '/test/echo/{id}',
    summary: 'test',
    tags: ['Test'],
    access: { kind: 'public' },
    request: {
      params: z.object({ id: z.uuid() }),
      query: z.object({ verbose: z.stringbool().optional() }),
      body: z.object({ name: z.string().min(1), count: z.number().int().positive() }),
    },
    responses: { 201: z.object({ id: z.string(), name: z.string(), count: z.number() }) },
  }),
  leaky: defineRoute({
    operationId: 'testLeaky',
    method: 'get',
    path: '/test/leaky',
    summary: 'test',
    tags: ['Test'],
    access: { kind: 'public' },
    responses: { 200: z.object({ name: z.string() }) },
  }),
  boom: defineRoute({
    operationId: 'testBoom',
    method: 'get',
    path: '/test/boom',
    summary: 'test',
    tags: ['Test'],
    access: { kind: 'public' },
    responses: { 200: z.object({}) },
  }),
  protected: defineRoute({
    operationId: 'testProtected',
    method: 'get',
    path: '/test/protected',
    summary: 'test',
    tags: ['Test'],
    access: { kind: 'organization', permission: 'customer.read' },
    responses: { 200: z.object({ secret: z.string() }) },
  }),
};

@Controller()
class TestController {
  @Contract(testRoutes.echo)
  echo(
    @Input('params') params: { id: string },
    @Input('body') body: { name: string; count: number },
  ) {
    return { id: params.id, ...body, internalCost: 99 };
  }

  @Contract(testRoutes.leaky)
  leaky() {
    return { name: 'Visible', internalNotes: 'never show the customer' };
  }

  @Contract(testRoutes.boom)
  boom(): never {
    throw new Error('database password is hunter2');
  }

  @Contract(testRoutes.protected)
  protectedRoute() {
    return { secret: 'should never be reached' };
  }
}

describe('[PLAT-004] API foundation', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({
      extraControllers: [TestController],
      routes: [...ROUTES, ...Object.values(testRoutes)],
    });
  });
  afterAll(async () => {
    await app.close();
  });

  describe('health', () => {
    it('reports liveness under the versioned prefix', async () => {
      const res = await http().get('/api/v1/health/live').expect(200);
      expect(res.body).toEqual({ status: 'ok' });
    });

    it('reports readiness including the database', async () => {
      const res = await http().get('/api/v1/health/ready').expect(200);
      expect(res.body).toEqual({ status: 'ok', checks: { database: 'ok' } });
    });
  });

  describe('correlation ids', () => {
    it('generates one per request and returns it', async () => {
      const a = await http().get('/api/v1/health/live');
      const b = await http().get('/api/v1/health/live');
      expect(a.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
      expect(a.headers['x-request-id']).not.toBe(b.headers['x-request-id']);
    });

    it('keeps a well-formed incoming id and replaces an unsafe one', async () => {
      const kept = await http().get('/api/v1/health/live').set('X-Request-Id', 'trace-0001-abc');
      expect(kept.headers['x-request-id']).toBe('trace-0001-abc');
      const replaced = await http()
        .get('/api/v1/health/live')
        .set('X-Request-Id', 'bad id <script>');
      expect(replaced.headers['x-request-id']).not.toBe('bad id <script>');
    });
  });

  describe('problem+json errors', () => {
    it('returns 404 for unknown routes with the correlation id', async () => {
      const res = await http().get('/api/v1/does-not-exist').expect(404);
      expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
      expect(res.body).toMatchObject({ status: 404, code: 'route_not_found' });
      expect(res.body.correlation_id).toBe(res.headers['x-request-id']);
    });

    it('returns 422 with field-level errors when input violates the contract', async () => {
      const res = await http()
        .post('/api/v1/test/echo/not-a-uuid')
        .send({ name: '', count: 1.5 })
        .expect(422);
      expect(res.body.code).toBe('validation_failed');
      const paths = res.body.errors.map((e: { path: string }) => e.path).sort();
      expect(paths).toEqual(['body.count', 'body.name', 'params.id']);
    });

    it('returns 400 for malformed JSON', async () => {
      const res = await http()
        .post('/api/v1/test/echo/0193a8f6-7c1e-7000-8000-000000000001')
        .set('Content-Type', 'application/json')
        .send('{"name": ')
        .expect(400);
      expect(res.body.code).toBe('malformed_json');
    });

    it('returns 413 for bodies over the 1 MB limit', async () => {
      const res = await http()
        .post('/api/v1/test/echo/0193a8f6-7c1e-7000-8000-000000000001')
        .send({ name: 'x'.repeat(1_100_000), count: 1 })
        .expect(413);
      expect(res.body.code).toBe('payload_too_large');
    });

    it('[PRD 11.1] refuses a state-changing request a browser sent from another site', async () => {
      const url = '/api/v1/test/echo/0193a8f6-7c1e-7000-8000-000000000001';
      const body = { name: 'Boiler service', count: 2 };
      const res = await http()
        .post(url)
        .set('Origin', 'https://attacker.example')
        .send(body)
        .expect(403);
      expect(res.body).toMatchObject({ code: 'cross_site_request', status: 403 });
      expect(res.body.correlation_id).toBe(res.headers['x-request-id']);
      // The app's own origin, requests without an Origin and safe methods pass.
      await http().post(url).set('Origin', 'http://localhost:3000').send(body).expect(201);
      await http().post(url).send(body).expect(201);
      await http().get('/api/v1/health/live').set('Origin', 'https://attacker.example').expect(200);
    });

    it('hides unexpected error details behind an opaque 500', async () => {
      const res = await http().get('/api/v1/test/boom').expect(500);
      expect(res.body).toMatchObject({ status: 500, code: 'internal_error' });
      expect(JSON.stringify(res.body)).not.toMatch(/hunter2|password|at .*\.ts/);
    });
  });

  describe('contracts', () => {
    it('uses the contract success status and returns validated input', async () => {
      const id = '0193a8f6-7c1e-7000-8000-000000000001';
      const res = await http()
        .post(`/api/v1/test/echo/${id}`)
        .send({ name: 'Boiler service', count: 2 })
        .expect(201);
      expect(res.body).toEqual({ id, name: 'Boiler service', count: 2 });
    });

    it('strips fields the response contract does not declare', async () => {
      const res = await http().get('/api/v1/test/leaky').expect(200);
      expect(res.body).toEqual({ name: 'Visible' });
    });
  });

  describe('deny-by-default access', () => {
    it('rejects protected routes without a session', async () => {
      const res = await http().get('/api/v1/test/protected').expect(401);
      expect(res.body.code).toBe('unauthenticated');
      expect(JSON.stringify(res.body)).not.toContain('should never be reached');
    });
  });

  describe('security headers', () => {
    it('sets helmet headers and hides the framework', async () => {
      const res = await http().get('/api/v1/health/live');
      expect(res.headers['x-powered-by']).toBeUndefined();
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    });

    it('allows CORS only for the web origin', async () => {
      const allowed = await http()
        .options('/api/v1/health/live')
        .set('Origin', 'http://localhost:3000')
        .set('Access-Control-Request-Method', 'GET');
      expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');
      const denied = await http()
        .options('/api/v1/health/live')
        .set('Origin', 'https://evil.example')
        .set('Access-Control-Request-Method', 'GET');
      // A fixed allowed origin is echoed, never the caller's, so browsers block other sites.
      expect(denied.headers['access-control-allow-origin']).not.toBe('https://evil.example');
    });
  });

  describe('API docs', () => {
    it('serves the OpenAPI document generated from the contracts', async () => {
      const res = await http().get('/api/docs/openapi.json').expect(200);
      expect(res.body).toEqual(
        JSON.parse(JSON.stringify(buildOpenApiDocument([...ROUTES, ...Object.values(testRoutes)]))),
      );
    });

    it('serves a Swagger UI page', async () => {
      await http().get('/api/docs').expect(200).expect('Content-Type', /html/);
      await http().get('/api/docs/assets/swagger-ui-bundle.js').expect(200);
    });
  });
});

describe('[PLAT-004] readiness when the database is down', () => {
  it('returns 503 problem+json', async () => {
    const app = await createTestApp({
      config: { databaseUrl: 'postgres://fsm_app:wrong@127.0.0.1:1/none' },
    });
    try {
      const res = await request(app.getHttpServer()).get('/api/v1/health/ready').expect(503);
      expect(res.body.code).toBe('not_ready');
    } finally {
      await app.close();
    }
  });
});

describe('contract coverage check', () => {
  it('refuses to boot when a handler has no contract', async () => {
    @Controller()
    class RawController {
      @Get('raw')
      raw() {
        return 'unchecked';
      }
    }
    await expect(createTestApp({ extraControllers: [RawController] })).rejects.toThrow(
      /RawController.raw is a route handler without @Contract/,
    );
  });

  it('refuses to boot when a registered contract has no handler', async () => {
    await expect(createTestApp({ routes: [...ROUTES, testRoutes.leaky] })).rejects.toThrow(
      /testLeaky .* has no handler/,
    );
  });
});
