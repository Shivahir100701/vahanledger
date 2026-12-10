export function triggerGmpQuotaExceeded(): void {
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
}

export function isGoogleMapsQuotaError(err: unknown): boolean {
  if (!err) return false;
  const raw =
    typeof err === 'string'
      ? err
      : err instanceof Error
      ? `${err.name} ${err.message}`
      : JSON.stringify(err);
  const msg = raw.toUpperCase();
  return (
    msg.includes('OVER_QUERY_LIMIT') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('QUOTA') ||
    msg.includes('429')
  );
}

export function notifyIfMapsQuotaError(err: unknown): boolean {
  if (isGoogleMapsQuotaError(err)) {
    triggerGmpQuotaExceeded();
    return true;
  }
  return false;
}
