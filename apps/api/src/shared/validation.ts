import { validator } from 'hono/validator';
import type { ZodType, z } from 'zod';
import { ValidationError } from '@bms/shared';

type Target = 'json' | 'query' | 'param';

/** Validate a request part with a shared Zod contract; failures become 422 VALIDATION_ERROR. */
export function validate<T extends ZodType, K extends Target>(target: K, schema: T) {
  const mw = validator(target, (value) => {
    const result = schema.safeParse(value);
    if (!result.success) {
      throw new ValidationError(
        'The request contains invalid data',
        result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    return result.data as z.output<T>;
  });
  // Metadata for the generated OpenAPI document (see shared/openapi.ts).
  return Object.assign(mw, { openapi: { target, schema } as ValidatorMeta });
}

export interface ValidatorMeta {
  target: Target;
  schema: ZodType;
}

export function parse<T extends ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ValidationError(
      'The request contains invalid data',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  return result.data;
}
