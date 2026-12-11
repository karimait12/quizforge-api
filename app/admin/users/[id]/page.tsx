import Link from 'next/link';
import { notFound } from 'next/navigation';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate, number } from '@/lib/utils';
import { suspendUser, reactivateUser, deleteUser, addAdminNote } from '../actions';
import { ConfirmForm } from '@/components/admin/confirm-form';

export const dynamic = 'force-dynamic';

export default async function UserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const [
    profileResult,
    statsResult,
    subscriptionResult,
    quizzesResult,
    attemptsResult,
    xpResult,
    achievementsResult,
    notesResult,
    notificationsResult,
    pushTokensResult,
  ] = await Promise.all([
    supabaseAdmin.from('profiles').select('*').eq('id', id).maybeSingle(),
    supabaseAdmin.from('user_stats').select('*').eq('user_id', id).maybeSingle(),
    supabaseAdmin.from('subscriptions').select('*').eq('user_id', id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from('quizzes').select('id, title, subject, difficulty, status, question_count, created_at').eq('user_id', id).order('created_at', { ascending: false }).limit(20),
    supabaseAdmin.from('quiz_attempts').select('id, score, total_questions, correct_answers, duration_seconds, completed_at, quiz_id, quizzes(title)').eq('user_id', id).order('completed_at', { ascending: false }).limit(20),
    supabaseAdmin.from('xp_transactions').select('*').eq('user_id', id).order('created_at', { ascending: false }).limit(50),
    supabaseAdmin.from('user_achievements').select('*').eq('user_id', id).order('earned_at', { ascending: false }),
    supabaseAdmin.from('admin_notes').select('id, note, created_at, admin_user_id').eq('user_id', id).order('created_at', { ascending: false }),
    supabaseAdmin.from('notification_deliveries').select('id, status, created_at, campaign_id, notification_campaigns(title, notification_type)').eq('user_id', id).order('created_at', { ascending: false }).limit(20),
    supabaseAdmin.from('push_tokens').select('id, token, platform, provider, last_seen_at').eq('user_id', id),
  ]);

  const profile = profileResult.data;
  if (!profile) notFound();

  const stats = statsResult.data;
  const subscription = subscriptionResult.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <Link href="/admin/users" className="text-sm text-muted-foreground hover:text-foreground">← Back to users</Link>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight">{profile.full_name || profile.email || 'User'}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{profile.email} · {profile.id}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {profile.status !== 'suspended' ? (
            <form action={async (formData) => { 'use server'; await suspendUser(profile.id, String(formData.get('reason') ?? '')); }}>
              <div className="flex gap-2">
                <input name="reason" placeholder="Suspension reason" className="input w-56" />
                <button className="btn btn-danger" type="submit">Suspend</button>
              </div>
            </form>
          ) : (
            <form action={async () => { 'use server'; await reactivateUser(profile.id); }}>
              <button className="btn btn-primary" type="submit">Reactivate</button>
            </form>
          )}
          <ConfirmForm action={async () => { 'use server'; await deleteUser(profile.id); }} message="Delete this user permanently? This cannot be undone.">
            <button className="btn btn-danger" type="submit">Delete</button>
          </ConfirmForm>
        </div>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Status" value={profile.status} />
        <Stat label="XP" value={number(stats?.xp)} />
        <Stat label="Level" value={stats?.level ?? 1} />
        <Stat label="Streak" value={stats?.streak ?? 0} />
        <Stat label="Quizzes" value={stats?.total_quizzes ?? 0} />
        <Stat label="Questions" value={stats?.total_questions ?? 0} />
        <Stat label="Accuracy" value={stats?.total_questions ? `${Math.round((stats.total_correct / stats.total_questions) * 100)}%` : '0%'} />
        <Stat label="Plan" value={subscription?.plan ?? 'free'} />
        <Stat label="Push tokens" value={pushTokensResult.data?.length ?? 0} />
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="card p-5">
          <h2 className="text-base font-semibold">Personal information</h2>
          <dl className="mt-4 grid gap-3 text-sm">
            <Row label="Full name" value={profile.full_name} />
            <Row label="Email" value={profile.email} />
            <Row label="Language" value={profile.preferred_language} />
            <Row label="Avatar URL" value={profile.avatar_url} />
            <Row label="Email verified" value={profile.email_verified ? 'Yes' : 'No'} />
            <Row label="Registered" value={formatDate(profile.created_at)} />
            <Row label="Last active" value={formatDate(profile.last_active_at)} />
            <Row label="Leaderboard opt-out" value={profile.leaderboard_opt_out ? 'Yes' : 'No'} />
            <Row label="Subscription status" value={subscription?.status ?? 'none'} />
            <Row label="Period end" value={formatDate(subscription?.current_period_end)} />
          </dl>
        </div>

        <div className="card p-5">
          <h2 className="text-base font-semibold">Admin notes</h2>
          <form action={async (formData) => { 'use server'; await addAdminNote(profile.id, String(formData.get('note') ?? '')); }} className="mt-4 space-y-3">
            <textarea name="note" className="input min-h-24" placeholder="Add an internal note..." />
            <button className="btn btn-primary" type="submit">Add note</button>
          </form>
          <div className="mt-4 space-y-3">
            {(notesResult.data ?? []).map((note: any) => (
              <div key={note.id} className="rounded-lg border border-border p-3 text-sm">
                <p>{note.note}</p>
                <p className="mt-2 text-xs text-muted-foreground">{formatDate(note.created_at)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="card p-5">
        <h2 className="text-base font-semibold">Quiz history</h2>
        <div className="table-wrap mt-4">
          <table className="data-table">
            <thead>
              <tr>
                <th>Quiz</th>
                <th>Score</th>
                <th>Correct</th>
                <th>Total</th>
                <th>Duration</th>
                <th>Completed</th>
              </tr>
            </thead>
            <tbody>
              {(attemptsResult.data ?? []).map((attempt: any) => (
                <tr key={attempt.id}>
                  <td>{attempt.quizzes?.title ?? attempt.quiz_id}</td>
                  <td>{attempt.score}%</td>
                  <td>{attempt.correct_answers}</td>
                  <td>{attempt.total_questions}</td>
                  <td>{attempt.duration_seconds}s</td>
                  <td>{formatDate(attempt.completed_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        <div className="card p-5">
          <h2 className="text-base font-semibold">XP transactions</h2>
          <div className="table-wrap mt-4">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Amount</th>
                  <th>Reason</th>
                  <th>Reference</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {(xpResult.data ?? []).map((transaction: any) => (
                  <tr key={transaction.id}>
                    <td>{transaction.amount}</td>
                    <td>{transaction.reason}</td>
                    <td className="text-xs text-muted-foreground">{transaction.ref_id ?? '—'}</td>
                    <td>{formatDate(transaction.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card p-5">
          <h2 className="text-base font-semibold">Achievements</h2>
          <div className="mt-4 flex flex-wrap gap-2">
            {(achievementsResult.data ?? []).map((achievement: any) => (
              <span key={achievement.id} className="badge badge-success">
                {achievement.label} · {formatDate(achievement.earned_at)}
              </span>
            ))}
            {(achievementsResult.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No achievements yet.</p> : null}
          </div>
        </div>
      </section>

      <section className="card p-5">
        <h2 className="text-base font-semibold">Notification history</h2>
        <div className="table-wrap mt-4">
          <table className="data-table">
            <thead>
              <tr>
                <th>Campaign</th>
                <th>Status</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {(notificationsResult.data ?? []).map((delivery: any) => (
                <tr key={delivery.id}>
                  <td>{delivery.notification_campaigns?.title ?? delivery.campaign_id}</td>
                  <td>{delivery.status}</td>
                  <td>{formatDate(delivery.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-2 text-2xl font-semibold">{String(value ?? '—')}</p>
    </div>
  );
}

function Row({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-border pb-2 last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{String(value ?? '—')}</dd>
    </div>
  );
}