import * as Sentry from '@sentry/nextjs';

/**
 * Creates a Sentry performance span that automatically tracks duration and
 * integrates with Sentry's tracing system. Spans are finished automatically
 * when garbage-collected, but you can also call setStatus() manually.
 *
 * Usage:
 *   const span = withSentryPerformanceSpan('my.operation', Date.now());
 *   // ... do work ...
 *   span.setStatus({ code: 1 }); 
 *   span.setAttribute('recordCount', 42);
 */
export function withSentryPerformanceSpan(
  operation: string,
  startTimestamp: number,
): Sentry.Span {
  const span = Sentry.startInactiveSpan({ op: 'db.operation', name: operation });

  // Attach duration/operation attributes when the span is ended.
  const originalEnd = span.end.bind(span);
  span.end = ((endTimestamp?: Parameters<typeof originalEnd>[0]) => {
    span.setAttribute('duration_ms', Date.now() - startTimestamp);
    span.setAttribute('operation', operation);
    return originalEnd(endTimestamp);
  }) as typeof span.end;

  return span;
}

/**
 * Records a database query duration and count to Sentry.
 * Call this after each batched or individual database operation.
 */
export function recordDbQuery(
  operation: string,
  durationMs: number,
  success: boolean,
  requestCount = 1,
  error?: Error,
) {
  const level = success ? 'info' : 'error';
  const tags = {
    operation,
    success: success.toString(),
  };

  const extra = {
    duration_ms: durationMs,
    request_count: requestCount,
  };

  if (error) {
    Sentry.captureException(error, { level, tags, extra });
  } else {
    // Log as message for successful queries to avoid noise
    Sentry.addBreadcrumb({
      category: 'db.query',
      message: `${operation} completed`,
      level,
      data: { duration_ms: durationMs, request_count: requestCount },
    });
  }
}

/**
 * Tracks Supabase query performance. Wrap database calls with this
 * to automatically record duration and error context.
 */
export async function withDbTiming<T>(
  operation: string,
  fn: () => Promise<T>,
): Promise<{ result: T; durationMs: number; error?: Error }> {
  const start = Date.now();
  try {
    const result = await fn();
    const duration = Date.now() - start;
    recordDbQuery(operation, duration, true);
    return { result, durationMs: duration };
  } catch (error) {
    const duration = Date.now() - start;
    const err = error instanceof Error ? error : new Error(String(error));
    recordDbQuery(operation, duration, false, 1, err);
    throw err;
  }
}