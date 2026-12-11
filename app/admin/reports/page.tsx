import { getAdminSession } from '@/lib/admin-auth';
import { redirect } from 'next/navigation';

export default async function ReportsPage() {
  const session = await getAdminSession();
  if (!session) redirect('/login');
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
        <p className="mt-1 text-sm text-muted-foreground">Operational reports will appear here.</p>
      </header>
      <div className="card p-6 text-sm text-muted-foreground">No reports generated yet.</div>
    </div>
  );
}
