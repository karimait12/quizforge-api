'use client';

import { useState } from 'react';

export default function TestNotificationForm() {
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setStatus(null);
    const form = e.currentTarget;
    const fd = new FormData(form);
    const payload = {
      title: String(fd.get('title') ?? ''),
      body: String(fd.get('body') ?? ''),
      userId: String(fd.get('userId') ?? ''),
      token: String(fd.get('token') ?? ''),
    };
    try {
      const res = await fetch('/api/admin/notifications/test', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus(`Error: ${json?.error ?? res.status}`);
      } else {
        setStatus(`OK: ${json?.tickets?.length ?? 0} ticket(s). ${json?.hint ?? ''}`);
      }
    } catch (err) {
      setStatus(`Network error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <input name="title" className="input" placeholder="Title" defaultValue="QuizForge test" />
      <input name="body" className="input" placeholder="Body" defaultValue="Push notifications are working." />
      <input name="userId" className="input" placeholder="User ID (optional)" />
      <input name="token" className="input" placeholder="Expo token (optional)" />
      <button className="btn" type="submit" disabled={loading}>
        {loading ? 'Sending...' : 'Send test'}
      </button>
      {status ? <p className="text-sm text-muted-foreground">{status}</p> : null}
    </form>
  );
}