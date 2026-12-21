import { BadRequestException, type PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';

/** Validates a request's query parameters with a zod schema; any mismatch answers 400 with no detail (FR-037). */
export class ZodQueryPipe<Output> implements PipeTransform<unknown, Output> {
  constructor(private readonly schema: ZodType<Output>) {}

  transform(value: unknown): Output {
    const result = this.schema.safeParse(value);
    if (!result.success) throw new BadRequestException({ error: 'invalid_query' });
    return result.data;
  }
}
