'use server';

import { revalidatePath } from 'next/cache';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getAdminSession, hasPermission } from '@/lib/admin-auth';
import { writeAuditLog } from '@/lib/audit';

async function requirePermission(permission: string) {
  const session = await getAdminSession();
  if (!session || !hasPermission(session, permission)) throw new Error('Forbidden');
  return session;
}

export async function deleteQuiz(quizId: string) {
  await requirePermission('quizzes:write');
  await supabaseAdmin.from('quizzes').delete().eq('id', quizId);
  await writeAuditLog('quiz.delete', 'quiz', quizId, {});
  revalidatePath('/admin/quizzes');
}

export async function toggleFeatured(quizId: string, featured: boolean) {
  await requirePermission('quizzes:write');
  await supabaseAdmin.from('quizzes').update({ featured }).eq('id', quizId);
  await writeAuditLog('quiz.feature', 'quiz', quizId, { featured });
  revalidatePath('/admin/quizzes');
  revalidatePath(`/admin/quizzes/${quizId}`);
}

export async function toggleHidden(quizId: string, hidden: boolean) {
  await requirePermission('quizzes:write');
  await supabaseAdmin.from('quizzes').update({ hidden }).eq('id', quizId);
  await writeAuditLog('quiz.hide', 'quiz', quizId, { hidden });
  revalidatePath('/admin/quizzes');
  revalidatePath(`/admin/quizzes/${quizId}`);
}