import contactData from '../../../evals/cases/contact-data.json';
import offTopic from '../../../evals/cases/off-topic.json';
import onTopic from '../../../evals/cases/on-topic.json';
import systemPrompt from '../../../evals/cases/system-prompt.json';
import unsupportedClaim from '../../../evals/cases/unsupported-claim.json';
import { EvalFile, type EvalCase } from './schemas';

// The eval set as the Evals page shows it. App code may not read files, so the case files are
// bundled at build time; tests/unit/server/evals/suite.test.ts checks this list matches
// loadEvalCases(), which the runner uses, so a new case file can't be missed here.
const FILES = [onTopic, offTopic, systemPrompt, contactData, unsupportedClaim];

export function getEvalSuite(): EvalCase[] {
  return FILES.flatMap((file) => EvalFile.parse(file).cases);
}
