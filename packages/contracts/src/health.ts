import { z } from 'zod';
import { defineRoute } from './route.js';

export const HealthLiveSchema = z.object({ status: z.literal('ok') }).meta({ id: 'HealthLive' });

export const HealthReadySchema = z
  .object({
    status: z.literal('ok'),
    checks: z.object({ database: z.literal('ok') }),
  })
  .meta({ id: 'HealthReady' });

export const healthRoutes = {
  live: defineRoute({
    operationId: 'getHealthLive',
    method: 'get',
    path: '/health/live',
    summary: 'Liveness: the process is running',
    tags: ['Health'],
    access: { kind: 'public' },
    responses: { 200: HealthLiveSchema },
  }),
  ready: defineRoute({
    operationId: 'getHealthReady',
    method: 'get',
    path: '/health/ready',
    summary: 'Readiness: dependencies are reachable (503 when not)',
    tags: ['Health'],
    access: { kind: 'public' },
    responses: { 200: HealthReadySchema },
    errors: [503],
  }),
} as const;
