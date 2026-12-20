import { describe, expect, it } from 'vitest';
import { loadEvalCases } from '../../../../evals/cases';
import { getEvalSuite } from '@/server/evals/suite';

describe('getEvalSuite', () => {
  it('is the same eval set the runner loads from evals/cases/', () => {
    const ids = (cases: { id: string }[]) => cases.map((c) => c.id).sort();
    expect(ids(getEvalSuite())).toEqual(ids(loadEvalCases()));
  });
});
