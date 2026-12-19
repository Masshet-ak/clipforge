import type { z, ZodTypeAny } from 'zod';
import { AppError } from './errors';

export function parseWith<S extends ZodTypeAny>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data as z.output<S>;
  const issue = result.error.issues[0];
  const path = issue?.path?.length ? ` (${issue.path.join('.')})` : '';
  throw new AppError(400, 'VALIDATION_ERROR', `${issue?.message || 'Invalid request.'}${path}`);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function requireUuidParam(value: string | undefined, label = 'id'): string {
  if (!value || !UUID_RE.test(value)) {
    throw new AppError(400, 'INVALID_ID', `The ${label} in the URL is not valid.`);
  }
  return value;
}
