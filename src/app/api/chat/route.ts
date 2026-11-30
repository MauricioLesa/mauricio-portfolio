import { z } from 'zod';
import { ChatRequest } from '@/shared/chat';
import { chat } from '@/server/assistant/chat';
import { getAssistantDeps } from '@/server/assistant/deps';
import { visitorHashFrom } from '@/server/limits/visitor';
import { log } from '@/server/log';

// T076: POST /api/chat. Validates, applies the limits, then streams ChatEvents as SSE.
// No runtime/dynamic exports: cacheComponents forbids them, and a POST handler always runs per request on Node.

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ code: 'invalid_request', message: 'Body must be JSON' }, { status: 400 });
  }

  const parsed = ChatRequest.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { code: 'invalid_request', message: 'Invalid request', fields: z.flattenError(parsed.error).fieldErrors },
      { status: 400 },
    );
  }

  let visitorHash: string;
  try {
    visitorHash = await visitorHashFrom(req.headers);
  } catch (error) {
    // Without the secret there is no rate limit, so the assistant stays closed until SSM answers.
    log.error('chat.visitor_hash_failed', { error });
    return refused('assistant_unavailable');
  }

  const result = await chat({ message: parsed.data.message, visitorHash }, await getAssistantDeps());
  if (!result.ok) return refused(result.reason, result.retryAfterSeconds);

  const encoder = new TextEncoder();
  const events = result.events;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of events) {
          controller.enqueue(encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    },
  });
}

/** The JSON answer when the assistant won't take the question: 429 for the rate limit, else 503. */
function refused(reason: 'rate_limited' | 'assistant_unavailable', retryAfterSeconds?: number): Response {
  const status = reason === 'rate_limited' ? 429 : 503;
  const message =
    reason === 'rate_limited'
      ? 'Too many questions for now. Please try again later.'
      : 'The assistant is resting for today. The CV and Projects pages have the details.';
  return Response.json(
    { code: reason, message, retryAfterSeconds },
    { status, headers: retryAfterSeconds ? { 'Retry-After': String(retryAfterSeconds) } : {} },
  );
}
