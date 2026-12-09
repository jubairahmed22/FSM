import { describe, expect, it } from 'vitest';
import { CreateOrganizationSchema } from './organizations.js';
import { buildOpenApiDocument } from './openapi.js';
import { ROUTES } from './routes.js';

describe('route registry', () => {
  it('has unique operation ids and method+path pairs', () => {
    const ids = ROUTES.map((r) => r.operationId);
    const keys = ROUTES.map((r) => `${r.method} ${r.path}`);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('builds a valid-looking OpenAPI 3.1 document with problem responses', () => {
    const doc = buildOpenApiDocument(ROUTES);
    expect(doc.openapi).toBe('3.1.0');
    const ready = doc.paths['/health/ready']?.get as { responses: Record<string, unknown> };
    expect(Object.keys(ready.responses)).toEqual(['200', '429', '500', '503']);
    expect(doc.components.schemas.Problem).toBeDefined();
  });

  it('is deterministic', () => {
    expect(JSON.stringify(buildOpenApiDocument(ROUTES))).toBe(
      JSON.stringify(buildOpenApiDocument(ROUTES)),
    );
  });
});

describe('[ORG-001] organization defaults validation', () => {
  const valid = {
    name: 'Northwind Plumbing LLC',
    displayName: 'Northwind Plumbing',
    slug: 'northwind-plumbing',
    countryCode: 'US',
    defaultCurrency: 'USD',
    timezone: 'America/Chicago',
    locale: 'en-US',
  };

  it('accepts explicit, valid defaults', () => {
    expect(CreateOrganizationSchema.parse(valid)).toEqual(valid);
  });

  it.each([
    ['timezone', 'Mars/Olympus'],
    ['defaultCurrency', 'XYZ1'],
    ['locale', 'not a locale!'],
    ['countryCode', 'usa'],
    ['slug', '-bad-'],
  ])('rejects an invalid %s', (field, value) => {
    const result = CreateOrganizationSchema.safeParse({ ...valid, [field]: value });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([field]);
  });
});
