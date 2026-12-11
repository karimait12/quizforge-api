export type OtpClaimClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

/**
 * Atomically claims one verification attempt for an OTP row via the
 * `claim_otp_attempt` SQL function (migration 0015). Returns false when the
 * code is used, expired, or the attempt budget is exhausted. The increment
 * and the budget check happen in a single conditional UPDATE in Postgres,
 * so concurrent requests cannot exceed max_attempts.
 */
export async function claimOtpAttempt(client: OtpClaimClient, otpId: string): Promise<boolean> {
  const { data, error } = await client.rpc('claim_otp_attempt', { p_id: otpId });
  if (error) {
    throw new Error(error.message);
  }
  return data === true;
}
