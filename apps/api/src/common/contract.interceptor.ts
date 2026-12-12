import {
  type CallHandler,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { map, type Observable } from 'rxjs';
import type { ZodType } from 'zod';
import type { RouteContract } from '@fsm/contracts';
import { RequestValidationError, type FieldIssue } from './api-error.js';
import { CONTRACT_METADATA, successStatus } from './contract.js';

type Location = 'params' | 'query' | 'body';
type ValidatedRequest = Request & { validated?: Partial<Record<Location, unknown>> };

/** Reads the contract-validated input; use instead of @Body()/@Query()/@Param(). */
export const Input = createParamDecorator((location: Location, ctx: ExecutionContext) => {
  return ctx.switchToHttp().getRequest<ValidatedRequest>().validated?.[location];
});

/**
 * Validates params/query/body against the route contract (422 on failure) and parses the
 * handler's result through the response schema. Zod objects strip unknown keys, so a field the
 * contract does not declare — an internal note, a cost — can never reach the client.
 */
@Injectable()
export class ContractInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const route = this.reflector.get<RouteContract | undefined>(
      CONTRACT_METADATA,
      ctx.getHandler(),
    );
    if (!route) return next.handle();

    const req = ctx.switchToHttp().getRequest<ValidatedRequest>();
    const issues: FieldIssue[] = [];
    const validated: Partial<Record<Location, unknown>> = {};
    for (const location of ['params', 'query', 'body'] as const) {
      const schema = route.request?.[location];
      if (!schema) continue;
      const result = schema.safeParse(location === 'body' ? (req.body ?? {}) : req[location]);
      if (result.success) {
        validated[location] = result.data;
      } else {
        for (const issue of result.error.issues) {
          issues.push({
            path: [location, ...issue.path.map(String)].join('.'),
            code: issue.code,
            message: issue.message,
          });
        }
      }
    }
    if (issues.length > 0) throw new RequestValidationError(issues);
    req.validated = validated;

    const responseSchema =
      route.responses[successStatus(route) as keyof RouteContract['responses']];
    if (route.produces === 'application/pdf' || route.produces === 'image/jpeg') {
      const type = route.produces;
      const res = ctx.switchToHttp().getResponse<Response>();
      return next.handle().pipe(
        map((result: { filename: string; body: Buffer }) => {
          if (!Buffer.isBuffer(result.body)) {
            throw new Error(`Response for ${route.operationId} is not a ${type} buffer`);
          }
          res.setHeader('Cache-Control', 'no-store');
          // StreamableFile makes Nest send raw bytes instead of serialising the Buffer as JSON.
          return new StreamableFile(result.body, {
            type,
            disposition: `attachment; filename="${result.filename}"`,
            length: result.body.length,
          });
        }),
      );
    }
    if (route.produces === 'text/csv') {
      const res = ctx.switchToHttp().getResponse<Response>();
      return next.handle().pipe(
        map((result: { filename: string; body: string }) => {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
          res.setHeader('Cache-Control', 'no-store');
          return parseResponse(route, responseSchema, result.body);
        }),
      );
    }
    return next.handle().pipe(map((result) => parseResponse(route, responseSchema, result)));
  }
}

function parseResponse(route: RouteContract, schema: ZodType | null | undefined, result: unknown) {
  if (!schema) return undefined;
  const parsed = schema.safeParse(result);
  if (!parsed.success) {
    // A server bug, not a client error: surface as 500 with the details only in logs.
    throw new Error(
      `Response for ${route.operationId} violates its contract: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}
