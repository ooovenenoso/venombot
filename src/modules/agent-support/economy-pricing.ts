export function quoteCredits(totalCents: number, creditsPerUsd: number): number {
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) throw new Error('invalid_total_cents');
  if (!Number.isSafeInteger(creditsPerUsd) || creditsPerUsd <= 0) throw new Error('invalid_credits_per_usd');
  const scaled = totalCents * creditsPerUsd;
  if (!Number.isSafeInteger(scaled)) throw new Error('invalid_credit_total');
  return Math.ceil(scaled / 100);
}
