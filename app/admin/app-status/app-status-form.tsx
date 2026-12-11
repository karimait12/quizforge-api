'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export type AppStatusFormValues = {
  maintenanceEnabled: boolean;
  titleAr: string;
  titleEn: string;
  titleFr: string;
  messageAr: string;
  messageEn: string;
  messageFr: string;
  eta: string | null;
  minAppVersion: string;
  updateUrlIos: string;
  updateUrlAndroid: string;
  updatedAt: string | null;
};

type FormState = AppStatusFormValues & { etaLocal: string };

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

function toIso(local: string): string | null {
  if (!local) return null;
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const inputClass = 'input w-full';
const labelClass = 'mb-1 block text-xs font-medium text-muted-foreground';

export function AppStatusForm({ initial }: { initial: AppStatusFormValues }) {
  const router = useRouter();
  const [values, setValues] = useState<FormState>({
    ...initial,
    etaLocal: toLocalInput(initial.eta),
  });
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  async function save(override?: boolean) {
    setSaving(true);
    setFeedback(null);
    try {
      const response = await fetch('/api/admin/maintenance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          maintenanceEnabled: override ?? values.maintenanceEnabled,
          titleAr: values.titleAr,
          titleEn: values.titleEn,
          titleFr: values.titleFr,
          messageAr: values.messageAr,
          messageEn: values.messageEn,
          messageFr: values.messageFr,
          eta: toIso(values.etaLocal),
          minAppVersion: values.minAppVersion || null,
          updateUrlIos: values.updateUrlIos || null,
          updateUrlAndroid: values.updateUrlAndroid || null,
        }),
      });
      const json = (await response.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new Error(json.error?.message ?? `Request failed (${response.status})`);
      }
      setFeedback({
        kind: 'ok',
        text:
          override === true
            ? 'Maintenance is ON — devices will block within ~30s.'
            : override === false
              ? 'Maintenance is OFF — devices will resume within ~30s.'
              : 'App status saved.',
      });
      router.refresh();
    } catch (error) {
      setFeedback({
        kind: 'error',
        text: error instanceof Error ? error.message : 'Could not save app status.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="card p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="font-semibold">Maintenance launcher</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Toggle instantly. Users see a localized blocking screen; admins stay signed in.
            </p>
            {values.updatedAt ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Last changed:{' '}
                {new Date(values.updatedAt).toISOString().replace('T', ' ').slice(0, 16)} UTC
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-danger"
              disabled={saving}
              onClick={() => void save(true)}
            >
              Turn maintenance ON
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving}
              onClick={() => void save(false)}
            >
              Turn maintenance OFF
            </button>
          </div>
        </div>
        <label className="mt-4 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={values.maintenanceEnabled}
            onChange={(event) => set('maintenanceEnabled', event.target.checked)}
          />
          Maintenance enabled
        </label>
      </section>

      <section className="card space-y-4 p-5">
        <div>
          <h2 className="font-semibold">Localized copy</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Leave a field empty to fall back to English (or the built-in default).
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          {([
            { code: 'en', titleKey: 'titleEn', messageKey: 'messageEn' },
            { code: 'fr', titleKey: 'titleFr', messageKey: 'messageFr' },
            { code: 'ar', titleKey: 'titleAr', messageKey: 'messageAr' },
          ] as const).map((lang) => (
            <div key={lang.code} className="space-y-3">
              <h3 className="text-sm font-medium uppercase text-muted-foreground">{lang.code}</h3>
              <div>
                <label className={labelClass}>Title</label>
                <input
                  className={inputClass}
                  value={values[lang.titleKey]}
                  onChange={(event) => set(lang.titleKey, event.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>Message</label>
                <textarea
                  className={`${inputClass} min-h-24`}
                  value={values[lang.messageKey]}
                  onChange={(event) => set(lang.messageKey, event.target.value)}
                />
              </div>
            </div>
          ))}
        </div>
        <div className="max-w-sm">
          <label className={labelClass}>Expected end time (optional, device local time)</label>
          <input
            className={inputClass}
            type="datetime-local"
            value={values.etaLocal}
            onChange={(event) => set('etaLocal', event.target.value)}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            Shown as “Back around 14:30”; also used for the Retry-After header.
          </p>
        </div>
      </section>

      <section className="card space-y-4 p-5">
        <div>
          <h2 className="font-semibold">Force update</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Devices below the minimum version must update before using the app.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <label className={labelClass}>Minimum app version</label>
            <input
              className={inputClass}
              placeholder="1.1.0"
              value={values.minAppVersion}
              onChange={(event) => set('minAppVersion', event.target.value)}
            />
          </div>
          <div>
            <label className={labelClass}>iOS store URL</label>
            <input
              className={inputClass}
              placeholder="https://apps.apple.com/..."
              value={values.updateUrlIos}
              onChange={(event) => set('updateUrlIos', event.target.value)}
            />
          </div>
          <div>
            <label className={labelClass}>Android store URL</label>
            <input
              className={inputClass}
              placeholder="https://play.google.com/..."
              value={values.updateUrlAndroid}
              onChange={(event) => set('updateUrlAndroid', event.target.value)}
            />
          </div>
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn btn-primary" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save all changes'}
        </button>
        <button
          className="btn"
          type="button"
          disabled={saving}
          onClick={() => {
            setValues({ ...initial, etaLocal: toLocalInput(initial.eta) });
            setFeedback(null);
          }}
        >
          Reset
        </button>
        {feedback ? (
          <span
            className={`text-sm ${feedback.kind === 'ok' ? 'text-emerald-500' : 'text-red-500'}`}
            role="status"
          >
            {feedback.text}
          </span>
        ) : null}
      </div>
    </div>
  );
}
