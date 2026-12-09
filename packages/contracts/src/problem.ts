import { z } from 'zod';

/** RFC 9457 problem details, extended with a stable `code` and the request correlation id. */
export const ProblemSchema = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    code: z.string().describe('Stable, machine-readable error code'),
    detail: z.string().optional(),
    correlation_id: z.string().describe('Echoes the X-Request-Id response header'),
    errors: z
      .array(
        z.object({
          path: z.string(),
          code: z.string(),
          message: z.string(),
        }),
      )
      .optional()
      .describe('Field-level validation errors (422)'),
  })
  .meta({ id: 'Problem' });

export type Problem = z.infer<typeof ProblemSchema>;
