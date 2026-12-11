import type { GatewayContext, GatewayPolicy } from './types.ts';
import { forbidden, unauthorized } from './errors.ts';
import { requirePremium } from './subscription-quota.ts';

export async function authorize(policy: GatewayPolicy, ctx: GatewayContext): Promise<void> {
  if (policy.auth === 'required' && !ctx.auth) {
    throw unauthorized('Authentication required');
  }
  if (!ctx.auth) return;

  if (policy.roles?.length) {
    const { data } = await ctx.auth.client
      .from('profiles')
      .select('role')
      .eq('id', ctx.auth.userId)
      .maybeSingle();
    const role = (data as { role?: unknown } | null | undefined)?.role;
    if (typeof role !== 'string' || !policy.roles.includes(role)) {
      throw forbidden('You do not have permission to perform this action.');
    }
  }

  if (policy.requirePremium) await requirePremium(ctx);
}
