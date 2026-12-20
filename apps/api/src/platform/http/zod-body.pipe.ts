import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';

/** Validates a request body with a zod schema; any mismatch answers 400 with no detail. */
export class ZodBodyPipe<Output> implements PipeTransform<unknown, Output> {
  constructor(private readonly schema: ZodType<Output>) {}

  transform(value: unknown): Output {
    const result = this.schema.safeParse(value);
    if (!result.success) throw new BadRequestException({ error: 'invalid_body' });
    return result.data;
  }
}
