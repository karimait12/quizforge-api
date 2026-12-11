import { supabaseAdmin } from '@/lib/supabase-admin';
import { formatDate } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export default async function SupportPage() {
  const [{ data: tickets }, { data: feedback }] = await Promise.all([
    supabaseAdmin.from('support_tickets').select('*, profiles(email, full_name)').order('created_at', { ascending: false }).limit(50),
    supabaseAdmin.from('user_feedback').select('*, profiles(email, full_name)').order('created_at', { ascending: false }).limit(50),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Support & feedback</h1>
        <p className="mt-1 text-sm text-muted-foreground">Manage tickets, user feedback, and reported content.</p>
      </div>

      <section className="card table-wrap">
        <h2 className="p-5 text-base font-semibold">Support tickets</h2>
        <table className="data-table">
          <thead>
            <tr>
              <th>Subject</th>
              <th>User</th>
              <th>Status</th>
              <th>Priority</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {(tickets ?? []).map((ticket: any) => (
              <tr key={ticket.id}>
                <td>
                  <p className="font-medium">{ticket.subject}</p>
                  <p className="text-xs text-muted-foreground">{ticket.message}</p>
                </td>
                <td>{ticket.profiles?.full_name || ticket.profiles?.email || ticket.user_id}</td>
                <td>{ticket.status}</td>
                <td>{ticket.priority}</td>
                <td>{formatDate(ticket.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {(tickets ?? []).length === 0 ? <p className="p-5 text-sm text-muted-foreground">No tickets.</p> : null}
      </section>

      <section className="card table-wrap">
        <h2 className="p-5 text-base font-semibold">User feedback</h2>
        <table className="data-table">
          <thead>
            <tr>
              <th>Type</th>
              <th>User</th>
              <th>Message</th>
              <th>Status</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {(feedback ?? []).map((item: any) => (
              <tr key={item.id}>
                <td>{item.feedback_type}</td>
                <td>{item.profiles?.full_name || item.profiles?.email || item.user_id}</td>
                <td>{item.message}</td>
                <td>{item.status}</td>
                <td>{formatDate(item.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {(feedback ?? []).length === 0 ? <p className="p-5 text-sm text-muted-foreground">No feedback.</p> : null}
      </section>
    </div>
  );
}