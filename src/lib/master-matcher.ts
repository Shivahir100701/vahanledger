export function normAlphaNumClient(value: string | null | undefined): string {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

const STOPWORDS = new Set([
  'pvt',
  'private',
  'ltd',
  'limited',
  'llp',
  'co',
  'company',
  'corp',
  'corporation',
  'inc',
  'incorporated',
  'india',
  'i',
  'ms',
  'm',
  's',
  'and',
  'the',
  'of',
  'p',
]);

const ABBREV: Record<string, string> = {
  engg: 'engineering',
  eng: 'engineering',
  chem: 'chemicals',
  chemical: 'chemicals',
  chems: 'chemicals',
  ind: 'industries',
  inds: 'industries',
  industry: 'industries',
  ent: 'enterprises',
  enterprise: 'enterprises',
  trans: 'transport',
  logi: 'logistics',
  petro: 'petrochemicals',
  petrochem: 'petrochemicals',
  lifescience: 'lifesciences',
  mfg: 'manufacturing',
};

export function normalizeEntityClient(value: string | null | undefined): string {
  const cleaned = String(value || '')
    .toLowerCase()
    .replace(/m\/s\.?/gi, ' ')
    .replace(/p\.\s*ltd\.?/gi, ' pvt ltd ')
    .replace(/\(i\)/gi, ' india ')
    .replace(/life\s+sciences?/gi, ' lifesciences ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return (
    cleaned
      .split(' ')
      .map((t) => ABBREV[t] || t)
      .filter((t) => t.length > 0 && !STOPWORDS.has(t))
      .join(' ')
      .trim() || cleaned
  );
}

function damerauEditSim(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const al = a.length;
  const bl = b.length;
  const dp: number[][] = Array.from({ length: al + 1 }, () => Array(bl + 1).fill(0));
  for (let i = 0; i <= al; i++) dp[i][0] = i;
  for (let j = 0; j <= bl; j++) dp[0][j] = j;
  for (let i = 1; i <= al; i++) {
    for (let j = 1; j <= bl; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = best;
    }
  }
  return Math.max(0, 1 - dp[al][bl] / Math.max(al, bl));
}

export function resolveBillingCustomerFromConsignor<
  TCust extends { id: number; customerName: string; companyName?: string | null; gstin?: string | null },
  TParty extends { id: number; name: string; gstin?: string | null; linkedCustomerId?: number | null }
>(consignor: TParty | undefined, customers: TCust[]): { customer: TCust | null; reason: string } {
  if (!consignor || customers.length === 0) return { customer: null, reason: '' };

  if (consignor.linkedCustomerId) {
    const direct = customers.find((c) => c.id === consignor.linkedCustomerId);
    if (direct) return { customer: direct, reason: 'Linked Customer on Consignor Master' };
  }

  if (consignor.gstin) {
    const targetGstin = normAlphaNumClient(consignor.gstin);
    if (targetGstin.length >= 10) {
      const byGst = customers.find((c) => normAlphaNumClient(c.gstin) === targetGstin);
      if (byGst) return { customer: byGst, reason: `GSTIN match (${consignor.gstin})` };
    }
  }

  const targetNorm = normalizeEntityClient(consignor.name);
  const targetAlpha = targetNorm.replace(/\s+/g, '');
  let best: { customer: TCust; score: number } | null = null;

  for (const c of customers) {
    for (const candidateName of [c.customerName, c.companyName || '']) {
      if (!candidateName) continue;
      const candNorm = normalizeEntityClient(candidateName);
      if (!candNorm) continue;
      if (candNorm === targetNorm) {
        return { customer: c, reason: 'Exact Consignor name match in Customer Master' };
      }
      const candAlpha = candNorm.replace(/\s+/g, '');
      const sim = Math.max(
        damerauEditSim(targetAlpha, candAlpha),
        candNorm.includes(targetNorm) || targetNorm.includes(candNorm) ? 0.88 : 0
      );
      if (sim >= 0.78 && (!best || sim > best.score)) {
        best = { customer: c, score: sim };
      }
    }
  }

  if (best) {
    return {
      customer: best.customer,
      reason: `Matched Consignor (${Math.round(best.score * 100)}% similarity)`,
    };
  }
  return { customer: null, reason: '' };
}
