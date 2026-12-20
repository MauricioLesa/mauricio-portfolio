// The model id the offline fake provider (CHAT_PROVIDER=fake, getModel.ts) reports, priced at zero
// in pricing.ts. Its own module without `server-only`, so the eval seed data (seed.ts) and the e2e
// tests that import it can use it too.
export const FAKE_MODEL_ID = 'fake';
