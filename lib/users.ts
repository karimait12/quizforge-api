import { supabaseAdmin } from '@/lib/supabase-admin';

export async function getUserByEmail(email: string) {
  const normalized = email.toLowerCase().trim();
  // Supabase auth-js has no getUserByEmail; paginate listUsers.
  let page = 1;
  const perPage = 1000;
  while (true) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
    if (error || !data?.users) return null;
    const found = data.users.find((u) => (u.email || '').toLowerCase() === normalized);
    if (found) return found;
    if (data.users.length < perPage) return null;
    page += 1;
  }
}