'use client';

import { useState } from 'react';

type ProviderTestResult = {
  provider: string;
  model: string | null;
  status: 'healthy' | 'failed' | 'skipped';
  latencyMs: number | null;
  detail: string;
};

type ProviderTestResponse = {
  results: ProviderTestResult[];
  checkedAt: string;
};

export function AIProviderTests({ canTest }: { canTest: boolean }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ProviderTestResponse | null>(null);

  async function testProviders() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/admin/system/ai-test', {
        method: 'POST',
        credentials: 'include',
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const raw = body?.error;
        const detail =
          typeof raw === 'string'
            ? raw
            : typeof raw?.message === 'string'
              ? raw.message
              : 'Could not test AI providers.';
        throw new Error(
          response.status === 403
            ? 'Your account does not have permission to test AI providers.'
            : detail,
        );
      }
      setReport(body as ProviderTestResponse);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not test AI providers.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold">AI provider tests</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Send a small structured-output request to each configured provider. This may incur minimal provider usage.
          </p>
        </div>
        <button
          className="btn"
          type="button"
          onClick={testProviders}
          disabled={!canTest || loading}
          title={!canTest ? 'Requires AI write permission' : undefined}
        >
          {loading ? 'Testing providers…' : 'Test all providers'}
        </button>
      </div>

      {!canTest ? (
        <p className="mt-4 text-sm text-muted-foreground">
          You need AI write permission to run provider tests.
        </p>
      ) : null}
      {error ? (
        <p className="mt-4 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      {report ? (
        <div className="mt-5 space-y-3" aria-live="polite">
          <div className="grid gap-3 sm:grid-cols-2">
            {report.results.map((result) => {
              const statusColor =
                result.status === 'healthy'
                  ? 'text-green-600'
                  : result.status === 'failed'
                    ? 'text-destructive'
                    : 'text-muted-foreground';
              return (
                <div key={result.provider} className="rounded-lg border p-4">
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-medium capitalize">{result.provider}</p>
                    <p className={`text-sm font-semibold capitalize ${statusColor}`}>
                      {result.status}
                    </p>
                  </div>
                  <p className="mt-1 break-all text-xs text-muted-foreground">
                    {result.model ?? 'No model configured'}
                    {result.latencyMs === null ? '' : ` · ${result.latencyMs} ms`}
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">{result.detail}</p>
                </div>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">
            Last tested: {new Date(report.checkedAt).toLocaleString()}
          </p>
        </div>
      ) : null}
    </section>
  );
}
