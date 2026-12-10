import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  accounts,
  consignorsConsignees,
  customers,
  drivers,
  driverVehicleAssignments,
  ocrMasterMappings,
  referenceMasters,
  suppliers,
  vehicles,
} from '../db/schema.ts';

export type OcrModule =
  | 'lr'
  | 'purchase_bill'
  | 'diesel'
  | 'expense'
  | 'vehicle'
  | 'driver'
  | 'customer'
  | 'supplier';

export interface OcrInputFile {
  fileName: string;
  mimeType: string;
  dataBase64: string;
}

export interface MasterCandidate {
  id?: number;
  value: string;
  label: string;
  subLabel?: string;
  score: number;
  matchType: 'exact' | 'history' | 'similar';
}

export interface MasterMatch {
  id?: number;
  value: string;
  label: string;
  rawExtracted: string;
  score: number;
  matchType: 'exact' | 'history' | 'similar';
  status: 'exact' | 'high_confidence' | 'ambiguous' | 'suggested' | 'unmatched';
  candidates: MasterCandidate[];
}

export interface OcrExtractedRecord {
  recordIndex: number;
  sourceFileIndex: number;
  sourceFileName: string;
  summary: string;
  fields: Record<string, any>;
  fieldConfidence: Record<string, 'high' | 'medium' | 'low' | 'unreadable'>;
  unreadableFields: string[];
  warnings: string[];
  needsConfirmation: boolean;
  matchedMasters: Record<string, MasterMatch>;
}

export class GeminiUpstreamError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = 'GeminiUpstreamError';
    this.statusCode = statusCode;
  }
}

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiUpstreamError(
      'GEMINI_API_KEY is not configured in the server environment. Configure it in Settings > Secrets.',
      500
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractGeminiErrorInfo(err: any): { code: number; status: string; message: string } {
  const rawMsg = String(err?.message || err || '');
  let code = Number(err?.status || err?.code || 0);
  let status = String(err?.statusText || '');
  let message = rawMsg;

  if (rawMsg.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMsg);
      const inner = parsed?.error || parsed;
      if (inner?.code) code = Number(inner.code) || code;
      if (inner?.status) status = String(inner.status);
      if (inner?.message) message = String(inner.message);
    } catch {
      // keep original message
    }
  }
  return { code, status, message };
}

function isTransientError(err: any): boolean {
  const { code, status, message } = extractGeminiErrorInfo(err);
  const combined = `${code} ${status} ${message}`.toLowerCase();
  return (
    code === 503 ||
    code === 502 ||
    code === 504 ||
    code === 500 ||
    code === 429 ||
    combined.includes('unavailable') ||
    combined.includes('high demand') ||
    combined.includes('overloaded') ||
    combined.includes('deadline_exceeded') ||
    combined.includes('econnreset') ||
    combined.includes('fetch failed') ||
    combined.includes('socket')
  );
}

const OCR_MODEL_CHAIN: Array<{ model: string; thinkingLevel: ThinkingLevel }> = [
  { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
  { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
];

async function generateOcrJsonWithFallback(
  ai: GoogleGenAI,
  parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }>,
  systemInstruction: string
): Promise<{ text: string; model: string }> {
  let lastError: any = null;

  for (const candidate of OCR_MODEL_CHAIN) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: candidate.model,
          contents: { parts },
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            thinkingConfig: {
              thinkingLevel: candidate.thinkingLevel,
            },
          },
        });
        const text = response.text;
        if (!text || !text.trim()) {
          throw new Error('Empty OCR output from model');
        }
        return { text, model: candidate.model };
      } catch (err: any) {
        lastError = err;
        const info = extractGeminiErrorInfo(err);
        console.warn(
          `[AI OCR] Model ${candidate.model} attempt ${attempt}/${maxAttempts} failed (${info.code || info.status || 'ERR'}): ${info.message.slice(0, 160)}`
        );

        if (!isTransientError(err)) {
          if (info.code === 403 || info.status === 'PERMISSION_DENIED' || info.message.toLowerCase().includes('api_key')) {
            throw new GeminiUpstreamError(
              'Gemini API key permission error. Please verify your API key in Settings > Secrets.',
              403
            );
          }
          if (info.code === 400) {
            throw new GeminiUpstreamError(
              `Document could not be processed: ${info.message || 'Check image/PDF format and try again.'}`,
              400
            );
          }
          break;
        }

        if (attempt < maxAttempts) {
          const jitter = Math.floor(Math.random() * 350);
          await sleep(800 * attempt + jitter);
        }
      }
    }
  }

  const info = extractGeminiErrorInfo(lastError);
  if (info.code === 429 || info.status === 'RESOURCE_EXHAUSTED') {
    throw new GeminiUpstreamError(
      'AI OCR quota limit reached right now. Please wait a minute and retry, or check your API key tier in Settings > Secrets.',
      429
    );
  }
  if (info.code === 503 || info.status === 'UNAVAILABLE' || info.message.toLowerCase().includes('high demand')) {
    throw new GeminiUpstreamError(
      'AI OCR service is temporarily busy due to high demand (even after automatic fallback). Please click Retry in a few seconds.',
      503
    );
  }
  throw new GeminiUpstreamError(
    info.message || 'AI OCR extraction failed. Please retry with clearer images.',
    502
  );
}

// ==================== NORMALIZATION & FUZZY MATCHING ====================

export function normAlphaNum(value: string | null | undefined): string {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function normText(value: string | null | undefined): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const CORP_STOPWORDS = new Set([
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

const ABBREV_EXPANSIONS: Record<string, string> = {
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
  tpt: 'transport',
  trpt: 'transport',
  logi: 'logistics',
  logistic: 'logistics',
  petro: 'petrochemicals',
  petrochem: 'petrochemicals',
  lifescience: 'lifesciences',
  mfg: 'manufacturing',
  intl: 'international',
  int: 'international',
  sol: 'solutions',
  dist: 'distributors',
  mktg: 'marketing',
  acid: 'acid',
  acids: 'acid',
};

export function normalizeCompanyEntityName(value: string | null | undefined): string {
  let text = String(value || '')
    .toLowerCase()
    .replace(/m\/s\.?/gi, ' ')
    .replace(/p\.\s*ltd\.?/gi, ' pvt ltd ')
    .replace(/\(i\)/gi, ' india ')
    .replace(/life\s+sciences?/gi, ' lifesciences ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '';

  const tokens = text
    .split(' ')
    .map((t) => ABBREV_EXPANSIONS[t] || t)
    .filter((t) => t.length > 0 && !CORP_STOPWORDS.has(t));

  return tokens.join(' ').trim() || normText(value);
}

function damerauLevenshteinDistance(a: string, b: string): number {
  const alen = a.length;
  const blen = b.length;
  if (alen === 0) return blen;
  if (blen === 0) return alen;
  const dp: number[][] = Array.from({ length: alen + 1 }, () => Array(blen + 1).fill(0));
  for (let i = 0; i <= alen; i++) dp[i][0] = i;
  for (let j = 0; j <= blen; j++) dp[0][j] = j;
  for (let i = 1; i <= alen; i++) {
    for (let j = 1; j <= blen; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = best;
    }
  }
  return dp[alen][blen];
}

function editSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 0;
  return Math.max(0, 1 - damerauLevenshteinDistance(a, b) / maxLen);
}

function bigrams(str: string): string[] {
  if (str.length < 2) return [str];
  const out: string[] = [];
  for (let i = 0; i < str.length - 1; i++) {
    out.push(str.slice(i, i + 2));
  }
  return out;
}

function diceSimilarityRaw(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 3 && b.includes(a)) return 0.91;
  if (b.length >= 3 && a.includes(b)) return 0.89;

  const aGrams = bigrams(a);
  const bGrams = bigrams(b);
  const map = new Map<string, number>();
  for (const g of aGrams) map.set(g, (map.get(g) || 0) + 1);
  let overlap = 0;
  for (const g of bGrams) {
    const count = map.get(g) || 0;
    if (count > 0) {
      overlap++;
      map.set(g, count - 1);
    }
  }
  return (2 * overlap) / (aGrams.length + bGrams.length);
}

export function computeNameSimilarity(aRaw: string, bRaw: string): number {
  const aBasic = normText(aRaw);
  const bBasic = normText(bRaw);
  if (!aBasic || !bBasic) return 0;
  if (aBasic === bBasic) return 1;

  const aEnt = normalizeCompanyEntityName(aRaw);
  const bEnt = normalizeCompanyEntityName(bRaw);
  if (aEnt && bEnt && aEnt === bEnt) return 0.98;

  const diceBasic = diceSimilarityRaw(aBasic, bBasic);
  const diceEnt = aEnt && bEnt ? diceSimilarityRaw(aEnt, bEnt) : 0;
  const editEnt = aEnt && bEnt ? editSimilarity(aEnt.replace(/\s+/g, ''), bEnt.replace(/\s+/g, '')) : 0;
  const editBasic = editSimilarity(aBasic.replace(/\s+/g, ''), bBasic.replace(/\s+/g, ''));

  // Weighted fuzzy token comparison (uses edit similarity per token for OCR handwriting tolerance)
  const aTokens = (aEnt || aBasic).split(' ').filter((t) => t.length >= 2);
  const bTokens = (bEnt || bBasic).split(' ').filter((t) => t.length >= 2);
  let tokenScore = 0;
  if (aTokens.length > 0 && bTokens.length > 0) {
    let sum = 0;
    for (const at of aTokens) {
      let bestTok = 0;
      for (const bt of bTokens) {
        if (bt === at) {
          bestTok = 1;
          break;
        }
        if (bt.startsWith(at) || at.startsWith(bt)) {
          bestTok = Math.max(bestTok, 0.9);
        } else {
          bestTok = Math.max(bestTok, editSimilarity(at, bt));
        }
      }
      sum += bestTok;
    }
    const lenPenalty =
      Math.min(aTokens.length, bTokens.length) / Math.max(aTokens.length, bTokens.length);
    tokenScore = (sum / aTokens.length) * (0.7 + 0.3 * lenPenalty);
  }

  return Math.min(0.97, Math.max(diceBasic * 0.95, diceEnt * 0.97, editEnt * 0.96, editBasic * 0.94, tokenScore * 0.96));
}

function buildMasterMatch<T>(params: {
  raw: string | null | undefined;
  items: T[];
  getTexts: (item: T) => Array<string | null | undefined>;
  getId: (item: T) => number | undefined;
  getLabel: (item: T) => string;
  getSubLabel?: (item: T) => string | undefined;
  historyMappings?: Array<typeof ocrMasterMappings.$inferSelect>;
  minCandidateScore?: number;
  autoSelectThreshold?: number;
  codeMode?: boolean;
}): MasterMatch | null {
  const cleaned = String(params.raw || '').trim();
  if (cleaned.length < 2) return null;

  const minCand = params.minCandidateScore ?? 0.5;
  const autoThresh = params.autoSelectThreshold ?? 0.78;
  const normRawBasic = normText(cleaned);
  const normRawEnt = normalizeCompanyEntityName(cleaned);
  const normRawCode = normAlphaNum(cleaned);

  // 1. Check previous user-confirmed mapping history first
  if (params.historyMappings && params.historyMappings.length > 0) {
    const histMatch = params.historyMappings.find((hm) => {
      const hNorm = hm.rawTextNormalized;
      if (params.codeMode) {
        return normAlphaNum(hNorm) === normRawCode || hNorm === normRawBasic;
      }
      return hNorm === normRawBasic || (normRawEnt && hNorm === normRawEnt);
    });
    if (histMatch) {
      const matchedItem = params.items.find(
        (it) =>
          (histMatch.masterId !== null && params.getId(it) === histMatch.masterId) ||
          normText(params.getLabel(it)) === normText(histMatch.masterLabel)
      );
      if (matchedItem) {
        const id = params.getId(matchedItem);
        const label = params.getLabel(matchedItem);
        const cand: MasterCandidate = {
          id,
          value: id !== undefined ? String(id) : label,
          label,
          subLabel: params.getSubLabel?.(matchedItem),
          score: 0.99,
          matchType: 'history',
        };
        return {
          id,
          value: cand.value,
          label,
          rawExtracted: cleaned,
          score: 0.99,
          matchType: 'history',
          status: 'exact',
          candidates: [cand],
        };
      }
    }
  }

  // 2. Score all items and gather ranked candidates
  const scored: MasterCandidate[] = [];
  for (const item of params.items) {
    const id = params.getId(item);
    const label = params.getLabel(item);
    const subLabel = params.getSubLabel?.(item);
    let bestItemScore = 0;
    let isExact = false;

    if (params.codeMode) {
      const target = normAlphaNum(cleaned);
      if (target.length < 4) continue;
      for (const t of params.getTexts(item)) {
        const code = normAlphaNum(t);
        if (!code) continue;
        if (code === target) {
          bestItemScore = 1;
          isExact = true;
          break;
        }
        let s = Math.max(diceSimilarityRaw(target, code), editSimilarity(target, code));
        if (
          target.length >= 8 &&
          code.length >= 8 &&
          target.slice(-4) === code.slice(-4) &&
          target.slice(0, 2) === code.slice(0, 2)
        ) {
          s = Math.max(s, 0.88);
        }
        bestItemScore = Math.max(bestItemScore, s);
      }
    } else {
      for (const t of params.getTexts(item)) {
        if (!t) continue;
        if (normText(t) === normRawBasic) {
          bestItemScore = 1;
          isExact = true;
          break;
        }
        const s = computeNameSimilarity(cleaned, t);
        if (s > bestItemScore) bestItemScore = s;
      }
    }

    if (bestItemScore >= minCand) {
      scored.push({
        id,
        value: id !== undefined ? String(id) : label,
        label,
        subLabel,
        score: Math.round(bestItemScore * 100) / 100,
        matchType: isExact ? 'exact' : 'similar',
      });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const topCandidates = scored.slice(0, 3);
  if (topCandidates.length === 0) {
    return {
      value: '',
      label: '',
      rawExtracted: cleaned,
      score: 0,
      matchType: 'similar',
      status: 'unmatched',
      candidates: [],
    };
  }

  const top1 = topCandidates[0];
  const top2 = topCandidates[1];
  const margin = top2 ? top1.score - top2.score : 1;

  if (top1.matchType === 'exact' || top1.score >= 0.98) {
    return {
      id: top1.id,
      value: top1.value,
      label: top1.label,
      rawExtracted: cleaned,
      score: top1.score,
      matchType: 'exact',
      status: 'exact',
      candidates: topCandidates,
    };
  }

  if (top1.score >= autoThresh && margin >= 0.1) {
    return {
      id: top1.id,
      value: top1.value,
      label: top1.label,
      rawExtracted: cleaned,
      score: top1.score,
      matchType: 'similar',
      status: 'high_confidence',
      candidates: topCandidates,
    };
  }

  // Ambiguous (two close masters) or low-confidence suggestion -> return suggestions WITHOUT auto-forcing ID
  const status = top2 && margin < 0.1 && top1.score >= 0.62 ? 'ambiguous' : 'suggested';
  return {
    value: '',
    label: top1.label,
    rawExtracted: cleaned,
    score: top1.score,
    matchType: 'similar',
    status,
    candidates: topCandidates,
  };
}

const MODULE_SCHEMAS: Record<OcrModule, string> = {
  lr: `{
    "lrNumber": "string (from L.R. No. / Bilty No. / GC Note No., or empty if blank)",
    "lrDate": "YYYY-MM-DD",
    "vehicleNumber": "string (from Vehicle No / Tanker No / Lorry No e.g. GJ-12-BY-7751)",
    "driverName": "string (from Driver Name if printed, else empty)",
    "customerName": "string (only if a separate Billing Customer / Billed To party is explicitly shown; leave empty if only Consignor/Consignee exist)",
    "consignorName": "string (from CONSIGNOR / Sender / Shipper)",
    "consigneeName": "string (from CONSIGNEE / Receiver)",
    "productName": "string (from PRODUCT / Commodity / Description of Goods)",
    "loadingStation": "string (from FROM / Loading Station / Origin)",
    "destinationStation": "string (from TO / Destination Station / Unloading Point)",
    "grossWeight": number (in MT from GROSS WT.; convert KG by dividing by 1000 if > 1000),
    "tareWeight": number (in MT from TARE WT.),
    "netWeight": number (in MT from NET WT.),
    "freightRate": number (per MT or lump sum in INR if printed, else 0),
    "poNumber": "string (from PO No / Purchase Order No)",
    "freightOrderNumber": "string (from FO No / Freight Order No / D.O. NO. / Delivery Order No)",
    "gatePassNumber": "string (from GP No / Gate Pass No / Jetty)",
    "vesselDetails": "string (from VESSEL NAME / Vessel No / Ship Name / M.V.)",
    "terminalJetty": "string (from Terminal / Jetty if mentioned)",
    "tankNumber": "string (from TANK No. / Tank No / Storage Tank)",
    "billOfEntry": "string (from B/E. NO. / B/E No / BE No / Bill of Entry)",
    "additionalDocDetails": "string (any Gate Pass, Seal No., Invoice No., Shipping Bill, Container No., or additional port/terminal references)",
    "remarks": "string (any additional notes, value of goods, or instructions)"
  }`,
  purchase_bill: `{
    "supplierName": "string (vendor/seller business name)",
    "supplierGstin": "string (15-char GSTIN if visible)",
    "vendorBillNo": "string (vendor invoice/bill number)",
    "billDate": "YYYY-MM-DD",
    "dueDate": "YYYY-MM-DD (or same as billDate if not specified)",
    "vehicleNumber": "string (vehicle reg no if mentioned on bill)",
    "gstMode": "CGST_SGST | IGST | Exempt",
    "tdsRate": number (0 if not stated),
    "otherCharges": number (0 if none),
    "remarks": "string",
    "items": [
      {
        "itemDescription": "string",
        "hsnCode": "string",
        "quantity": number,
        "unit": "string e.g. Nos, Ltr, Kg, Set",
        "rate": number,
        "gstRate": number
      }
    ]
  }`,
  diesel: `{
    "entryDate": "YYYY-MM-DD",
    "vehicleNumber": "string",
    "driverName": "string",
    "pumpName": "string (fuel station / bunk / oil company name)",
    "quantityLitres": number,
    "ratePerLitre": number,
    "odometerReading": number or null,
    "paymentMode": "credit | cash | card | bank",
    "invoiceNumber": "string (slip/receipt/voucher number)",
    "remarks": "string"
  }`,
  expense: `{
    "expenseDate": "YYYY-MM-DD",
    "vehicleNumber": "string",
    "category": "string (e.g. Tyre Repair, Toll / FASTag, Mechanical Repair, RTO / Border, Workshop)",
    "amount": number,
    "paymentMode": "bank | cash | fastag | credit",
    "referenceNumber": "string (bill/receipt/voucher number)",
    "remarks": "string"
  }`,
  vehicle: `{
    "registrationNumber": "string e.g. MH-46-BB-4821",
    "vehicleType": "string e.g. 12-Wheeler Tanker, Heavy Goods Vehicle",
    "ownerName": "string",
    "ownershipType": "owned | attached | market_hired",
    "chassisNumber": "string",
    "engineNumber": "string",
    "insuranceExpiry": "YYYY-MM-DD or empty",
    "fitnessExpiry": "YYYY-MM-DD or empty",
    "permitExpiry": "YYYY-MM-DD or empty",
    "pucExpiry": "YYYY-MM-DD or empty",
    "fastagId": "string",
    "fastagBank": "string",
    "fuelType": "diesel | cng | electric",
    "capacityMt": number,
    "purchaseDate": "YYYY-MM-DD or empty"
  }`,
  driver: `{
    "fullName": "string",
    "fatherName": "string (S/o / Father name from DL or ID)",
    "mobile": "string",
    "address": "string",
    "licenceNumber": "string",
    "licenceExpiry": "YYYY-MM-DD or empty",
    "joiningDate": "YYYY-MM-DD or empty",
    "vehicleNumber": "string (if mentioned)",
    "documentNotes": "string (blood group, hazmat endorsement, ID details)"
  }`,
  customer: `{
    "customerName": "string",
    "companyName": "string",
    "gstin": "string",
    "pan": "string",
    "address": "string",
    "billingAddress": "string",
    "contactPerson": "string",
    "mobile": "string",
    "email": "string",
    "paymentTermsDays": number
  }`,
  supplier: `{
    "supplierName": "string",
    "supplierType": "fuel_pump | workshop | tyre_vendor | spare_parts | market_vehicle_owner | other",
    "gstin": "string",
    "address": "string",
    "contactPerson": "string",
    "mobile": "string",
    "email": "string",
    "paymentTermsDays": number
  }`,
};

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return trimmed;
}

export async function recordOcrMasterMapping(params: {
  companyId: number;
  masterType: string;
  rawText: string;
  masterId?: number | null;
  masterLabel: string;
}) {
  const rawSample = params.rawText.trim();
  const norm = normalizeCompanyEntityName(rawSample) || normText(rawSample);
  if (!rawSample || !norm || !params.masterLabel.trim()) return;

  await db
    .insert(ocrMasterMappings)
    .values({
      companyId: params.companyId,
      masterType: params.masterType,
      rawTextNormalized: norm,
      rawTextSample: rawSample.slice(0, 180),
      masterId: params.masterId ?? null,
      masterLabel: params.masterLabel.trim().slice(0, 180),
      usageCount: 1,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [
        ocrMasterMappings.companyId,
        ocrMasterMappings.masterType,
        ocrMasterMappings.rawTextNormalized,
      ],
      set: {
        rawTextSample: rawSample.slice(0, 180),
        masterId: params.masterId ?? null,
        masterLabel: params.masterLabel.trim().slice(0, 180),
        usageCount: sql`${ocrMasterMappings.usageCount} + 1`,
        updatedAt: new Date(),
      },
    });
}

export async function extractDocumentsWithOcr(params: {
  companyId: number;
  companyName: string;
  module: OcrModule;
  files: OcrInputFile[];
}): Promise<{
  records: OcrExtractedRecord[];
  model: string;
  filesProcessed: number;
}> {
  const ai = getClient();
  const cid = params.companyId;

  const [
    vehicleRows,
    driverRows,
    driverAssignRows,
    customerRows,
    partyRows,
    supplierRows,
    refRows,
    accountRows,
    mappingRows,
  ] = await Promise.all([
    db.select().from(vehicles).where(eq(vehicles.companyId, cid)),
    db.select().from(drivers).where(eq(drivers.companyId, cid)),
    db.select().from(driverVehicleAssignments).where(eq(driverVehicleAssignments.companyId, cid)),
    db.select().from(customers).where(eq(customers.companyId, cid)),
    db.select().from(consignorsConsignees).where(eq(consignorsConsignees.companyId, cid)),
    db.select().from(suppliers).where(eq(suppliers.companyId, cid)),
    db.select().from(referenceMasters).where(eq(referenceMasters.companyId, cid)),
    db.select().from(accounts).where(eq(accounts.companyId, cid)),
    db.select().from(ocrMasterMappings).where(eq(ocrMasterMappings.companyId, cid)),
  ]);

  const productRefs = refRows.filter((r) => r.masterType === 'product');
  const stationRefs = refRows.filter((r) => r.masterType === 'station');
  const pumpRefs = refRows.filter((r) => r.masterType === 'fuel_pump');
  const expCatRefs = refRows.filter((r) => r.masterType === 'expense_category');
  const vehTypeRefs = refRows.filter((r) => r.masterType === 'vehicle_type');

  const mappingsByType = (type: string) => mappingRows.filter((m) => m.masterType === type);

  const masterHints = {
    vehicles: vehicleRows.slice(0, 80).map((v) => v.registrationNumber),
    customers: customerRows.slice(0, 80).map((c) => c.customerName),
    consignorsConsignees: partyRows.slice(0, 80).map((p) => p.name),
    suppliers: supplierRows.slice(0, 60).map((s) => s.supplierName),
    drivers: driverRows.slice(0, 60).map((d) => d.fullName),
    products: productRefs.slice(0, 80).map((p) => p.name),
    stations: stationRefs.slice(0, 80).map((s) => s.name),
    pumps: pumpRefs.slice(0, 40).map((p) => p.name),
    expenseCategories: expCatRefs.slice(0, 40).map((e) => e.name),
  };

  const systemInstruction = `You are a precision Indian Transport & Logistics Document OCR Extraction Engine for "${params.companyName}".
Your job is to extract structured fields by understanding **field titles, headers, labels, and semantic context** across ANY transport document format (printed/handwritten Bilty / Lorry Receipt, weighbridge slip, loading memo, terminal/jetty dispatch challan, port customs B/E slip, vendor tax invoice, diesel slip, RTO RC/DL).

SEMANTIC EXTRACTION RULES (DO NOT RELY ON FIXED COORDINATES):
1. Read field labels/headers first (e.g., "L.R. No.", "CONSIGNOR", "CONSIGNEE", "FROM", "TO", "PRODUCT", "TANK No.", "VESSEL NAME", "B/E. NO.", "D.O. NO.", "F.O. No.", "TANKER NO.", "Vehicle No.", "GROSS WT.", "TARE WT.", "NET WT.") regardless of whether the layout is single-column, two-column, handwritten, stamped, or printed.
2. NEVER assume the top transporter letterhead name ("${params.companyName}" or another transport contractor's name printed at the top) is the Consignor, Consignee, or Customer! Read the actual labeled CONSIGNOR, CONSIGNEE, and BILLED TO rows.
3. Transcribe handwritten text carefully as written (e.g., "krishmuh lifesciences p. ltd", "GJ12BY7751", "A-Acid", "Kandla", "Changodar"). Notice Master Hints below to help disambiguate messy handwriting, ONLY when it clearly refers to that entity — if unsure or handwritten text differs, keep the literal reading and set "fieldConfidence" to "medium" or "low".
4. Recognize Indian chemical/bulk/port dispatch labels:
   - "TANK No." / "Tank No" / "Shore Tank" -> "tankNumber"
   - "VESSEL NAME" / "Vessel No" / "M.V." / "Ship" -> "vesselDetails"
   - "B/E. NO." / "BE No" / "Bill of Entry" -> "billOfEntry"
   - "F.O. No" / "FO No" / "Freight Order" / "D.O. NO." / "DO No" -> "freightOrderNumber" (also put "PO No" in "poNumber")
5. Convert Indian dates (DD/MM/YYYY, DD-MM-YYYY, DD.MM.YY like "03.12.26") strictly into ISO YYYY-MM-DD (e.g., "2026-12-03").
6. For weights: if printed in KG (e.g., 31560), convert to MT (31.560) by dividing by 1000. If already in MT (e.g., 31.560, 15.160, 16.400), keep in MT.
7. If a single image or multi-page PDF contains MULTIPLE separate slips/LRs/bills, emit a separate object in "records" for EACH distinct document.
8. NEVER invent missing or blank fields. If a labeled box on the form (such as Tank No., Vessel Name, B/E No., Driver Name) is blank/empty, return "" with confidence "high" (meaning cleanly read as blank). Only mark "low" or "unreadable" + add to "warnings" when text IS present but blurry/ambiguous/partially illegible.
9. Output ONLY valid JSON matching this exact envelope:
{
  "records": [
    {
      "sourceFileIndex": 0,
      "sourceFileName": "filename.jpg",
      "summary": "Brief 1-line summary of what was read",
      "fields": ${MODULE_SCHEMAS[params.module]},
      "fieldConfidence": { "fieldName": "high | medium | low | unreadable" },
      "unreadableFields": ["fieldName1"],
      "warnings": ["Concise verification note if any handwritten/unclear text needs operator review"]
    }
  ]
}`;

  const BATCH_SIZE = 2;
  const rawRecords: Array<any> = [];
  let usedModel = OCR_MODEL_CHAIN[0].model;

  for (let offset = 0; offset < params.files.length; offset += BATCH_SIZE) {
    const batchFiles = params.files.slice(offset, offset + BATCH_SIZE);
    const fileListText = batchFiles
      .map((f, i) => `File ${i}: ${f.fileName} (${f.mimeType})`)
      .join('\n');

    const promptText = `Target ERP Module: ${params.module}
Uploaded Files in this batch (${batchFiles.length}):
${fileListText}

Existing Company Master Hints (help disambiguate handwriting ONLY when document clearly matches; preserve exact literal reading if different or uncertain):
${JSON.stringify(masterHints)}

Extract all records from all ${batchFiles.length} uploaded document(s) now into strict JSON.`;

    const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [];
    for (const f of batchFiles) {
      const cleanBase64 = f.dataBase64.includes(',') ? f.dataBase64.split(',')[1] : f.dataBase64;
      parts.push({
        inlineData: {
          mimeType: f.mimeType,
          data: cleanBase64,
        },
      });
    }
    parts.push({ text: promptText });

    const { text: rawText, model } = await generateOcrJsonWithFallback(ai, parts, systemInstruction);
    usedModel = model;

    let parsed: { records?: Array<any> };
    try {
      parsed = JSON.parse(stripJsonFences(rawText));
    } catch {
      throw new GeminiUpstreamError(
        'AI OCR response could not be parsed cleanly. Please retry with a clearer photo or PDF.',
        502
      );
    }

    const batchRecords = Array.isArray(parsed?.records)
      ? parsed.records
      : Array.isArray(parsed)
      ? (parsed as any[])
      : [];

    for (let bi = 0; bi < batchRecords.length; bi++) {
      const rec = batchRecords[bi];
      const localSrcIdx =
        typeof rec?.sourceFileIndex === 'number' &&
        rec.sourceFileIndex >= 0 &&
        rec.sourceFileIndex < batchFiles.length
          ? rec.sourceFileIndex
          : Math.min(bi, batchFiles.length - 1);
      rawRecords.push({
        ...rec,
        sourceFileIndex: offset + localSrcIdx,
        sourceFileName: batchFiles[localSrcIdx]?.fileName || rec?.sourceFileName,
      });
    }
  }

  if (rawRecords.length === 0) {
    throw new GeminiUpstreamError(
      'No readable transport records were detected in the uploaded document(s). Try a clearer image or enter manually.',
      422
    );
  }

  // Deterministic server-side fuzzy matching + confidence scoring + mapping history
  const enrichedRecords: OcrExtractedRecord[] = rawRecords.map((rec, idx) => {
    const fields: Record<string, any> =
      rec?.fields && typeof rec.fields === 'object' ? { ...rec.fields } : {};
    const fieldConfidence: Record<string, 'high' | 'medium' | 'low' | 'unreadable'> =
      rec?.fieldConfidence && typeof rec.fieldConfidence === 'object' ? { ...rec.fieldConfidence } : {};
    const unreadableFields: string[] = Array.isArray(rec?.unreadableFields)
      ? rec.unreadableFields.map(String)
      : [];
    const warnings: string[] = Array.isArray(rec?.warnings) ? rec.warnings.map(String) : [];
    const matchedMasters: Record<string, MasterMatch> = {};

    const srcIdx =
      typeof rec?.sourceFileIndex === 'number' &&
      rec.sourceFileIndex >= 0 &&
      rec.sourceFileIndex < params.files.length
        ? rec.sourceFileIndex
        : Math.min(idx, params.files.length - 1);
    const sourceFileName =
      params.files[srcIdx]?.fileName || String(rec?.sourceFileName || `Document ${idx + 1}`);

    const registerMatchResult = (
      masterKey: string,
      fieldIdKey: string | null,
      fieldLabelKey: string | null,
      match: MasterMatch | null,
      displayEntity: string
    ) => {
      if (!match) return;
      matchedMasters[masterKey] = match;
      if (match.status === 'exact' || match.status === 'high_confidence') {
        if (fieldIdKey && match.id !== undefined) {
          fields[fieldIdKey] = String(match.id);
        }
        if (fieldLabelKey && match.label) {
          fields[fieldLabelKey] = match.label;
        }
      } else if (match.status === 'ambiguous') {
        if (fieldIdKey) delete fields[fieldIdKey];
        warnings.push(
          `Multiple similar ${displayEntity} records match "${match.rawExtracted}". Please select the exact Master record.`
        );
      } else if (match.status === 'suggested') {
        if (fieldIdKey) delete fields[fieldIdKey];
        warnings.push(
          `Possible ${displayEntity} match for "${match.rawExtracted}" is "${match.label}" (${Math.round(match.score * 100)}%). Confirm or pick from Master.`
        );
      } else if (match.status === 'unmatched') {
        if (fieldIdKey) delete fields[fieldIdKey];
        warnings.push(
          `No existing ${displayEntity} Master matched "${match.rawExtracted}". Please verify or select a Master record.`
        );
      }
    };

    // 1. Match Vehicle by registration number (strict threshold to prevent silent wrong vehicle selection)
    const rawVeh = fields.vehicleNumber || fields.registrationNumber;
    if (rawVeh) {
      const m = buildMasterMatch({
        raw: rawVeh,
        items: vehicleRows,
        getTexts: (v) => [v.registrationNumber],
        getId: (v) => v.id,
        getLabel: (v) => v.registrationNumber,
        getSubLabel: (v) => `${v.vehicleType} · ${v.ownerName}`,
        historyMappings: mappingsByType('vehicle'),
        minCandidateScore: 0.6,
        autoSelectThreshold: 0.88,
        codeMode: true,
      });
      registerMatchResult('vehicle', 'vehicleId', 'vehicleNumber', m, 'Vehicle');
    }

    // 2. Match Consignor (Sender) — require >=0.84 confidence for auto-selection; flag lower as suggested/ambiguous
    if (fields.consignorName) {
      const consignorItems = partyRows.filter(
        (p) => p.partyType === 'consignor' || p.partyType === 'both'
      );
      const m = buildMasterMatch({
        raw: fields.consignorName,
        items: consignorItems,
        getTexts: (p) => [p.name, p.city ? `${p.name} ${p.city}` : null],
        getId: (p) => p.id,
        getLabel: (p) => p.name,
        getSubLabel: (p) => [p.city, p.gstin].filter(Boolean).join(' · ') || 'Consignor Master',
        historyMappings: mappingsByType('consignor'),
        minCandidateScore: 0.48,
        autoSelectThreshold: 0.84,
      });
      registerMatchResult('consignor', 'consignorId', null, m, 'Consignor');
    }

    // 3. Match Consignee (Receiver)
    if (fields.consigneeName) {
      const consigneeItems = partyRows.filter(
        (p) => p.partyType === 'consignee' || p.partyType === 'both'
      );
      const m = buildMasterMatch({
        raw: fields.consigneeName,
        items: consigneeItems,
        getTexts: (p) => [p.name, p.city ? `${p.name} ${p.city}` : null],
        getId: (p) => p.id,
        getLabel: (p) => p.name,
        getSubLabel: (p) => [p.city, p.gstin].filter(Boolean).join(' · ') || 'Consignee Master',
        historyMappings: mappingsByType('consignee'),
        minCandidateScore: 0.48,
        autoSelectThreshold: 0.84,
      });
      registerMatchResult('consignee', 'consigneeId', null, m, 'Consignee');
    }

    // 4. Match Billing Customer (explicit GSTIN/name OR auto-inherited from matched Consignor)
    if (fields.customerName || fields.gstin) {
      let custMatch: MasterMatch | null = null;
      if (fields.gstin) {
        custMatch = buildMasterMatch({
          raw: fields.gstin,
          items: customerRows,
          getTexts: (c) => [c.gstin],
          getId: (c) => c.id,
          getLabel: (c) => c.customerName,
          getSubLabel: (c) => c.gstin || c.mobile,
          historyMappings: mappingsByType('customer'),
          codeMode: true,
        });
      }
      if (!custMatch || (custMatch.status !== 'exact' && custMatch.status !== 'high_confidence')) {
        if (fields.customerName) {
          custMatch = buildMasterMatch({
            raw: fields.customerName,
            items: customerRows,
            getTexts: (c) => [c.customerName, c.companyName],
            getId: (c) => c.id,
            getLabel: (c) => c.customerName,
            getSubLabel: (c) => c.gstin || c.mobile,
            historyMappings: mappingsByType('customer'),
            minCandidateScore: 0.48,
            autoSelectThreshold: 0.84,
          });
        }
      }
      registerMatchResult('customer', 'customerId', null, custMatch, 'Billing Customer');
    }

    // Auto-select Consignor -> Billing Customer when Customer isn't explicitly matched on the document
    if (!fields.customerId && (fields.consignorId || fields.consignorName)) {
      const matchedConsignorParty = fields.consignorId
        ? partyRows.find((p) => p.id === Number(fields.consignorId))
        : undefined;

      if (matchedConsignorParty?.linkedCustomerId) {
        const linkedCust = customerRows.find(
          (c) => c.id === matchedConsignorParty.linkedCustomerId
        );
        if (linkedCust) {
          fields.customerId = String(linkedCust.id);
          matchedMasters.customer = {
            id: linkedCust.id,
            value: String(linkedCust.id),
            label: linkedCust.customerName,
            rawExtracted: `Auto-selected from Consignor: ${matchedConsignorParty.name}`,
            score: 1,
            matchType: 'exact',
            status: 'exact',
            candidates: [
              {
                id: linkedCust.id,
                value: String(linkedCust.id),
                label: linkedCust.customerName,
                subLabel: linkedCust.gstin || linkedCust.mobile,
                score: 1,
                matchType: 'exact',
              },
            ],
          };
        }
      }

      if (!fields.customerId && matchedConsignorParty?.gstin) {
        const gstCust = customerRows.find(
          (c) =>
            c.gstin &&
            normAlphaNum(c.gstin) === normAlphaNum(matchedConsignorParty.gstin)
        );
        if (gstCust) {
          fields.customerId = String(gstCust.id);
          matchedMasters.customer = {
            id: gstCust.id,
            value: String(gstCust.id),
            label: gstCust.customerName,
            rawExtracted: `Auto-matched by Consignor GSTIN (${matchedConsignorParty.gstin})`,
            score: 1,
            matchType: 'exact',
            status: 'exact',
            candidates: [
              {
                id: gstCust.id,
                value: String(gstCust.id),
                label: gstCust.customerName,
                subLabel: gstCust.gstin || gstCust.mobile,
                score: 1,
                matchType: 'exact',
              },
            ],
          };
        }
      }

      if (!fields.customerId) {
        const sourceName = matchedConsignorParty?.name || fields.consignorName;
        const m = buildMasterMatch({
          raw: sourceName,
          items: customerRows,
          getTexts: (c) => [c.customerName, c.companyName],
          getId: (c) => c.id,
          getLabel: (c) => c.customerName,
          getSubLabel: (c) => c.gstin || c.mobile,
          historyMappings: mappingsByType('customer'),
          minCandidateScore: 0.48,
          autoSelectThreshold: 0.84,
        });
        registerMatchResult('customer', 'customerId', null, m, 'Billing Customer');
      }
    }

    // 5. Match Driver (or resolve from Driver Master Vehicle Assignment on lrDate)
    if (fields.driverName) {
      const m = buildMasterMatch({
        raw: fields.driverName,
        items: driverRows,
        getTexts: (d) => [d.fullName, `${d.fullName} ${d.fatherName}`],
        getId: (d) => d.id,
        getLabel: (d) => `${d.fullName} S/o ${d.fatherName}`,
        getSubLabel: (d) => d.licenceNumber,
        historyMappings: mappingsByType('driver'),
        minCandidateScore: 0.52,
        autoSelectThreshold: 0.78,
      });
      registerMatchResult('driver', 'driverId', null, m, 'Driver');
    } else if (params.module === 'lr' && fields.vehicleId) {
      const vid = Number(fields.vehicleId);
      const targetDate = String(fields.lrDate || new Date().toISOString().slice(0, 10));
      const assign = driverAssignRows
        .filter(
          (a) =>
            a.vehicleId === vid &&
            a.assignedDate <= targetDate &&
            (!a.unassignedDate || targetDate <= a.unassignedDate)
        )
        .sort((a, b) => (a.assignedDate < b.assignedDate ? 1 : -1))[0];
      const drv =
        (assign && driverRows.find((d) => d.id === assign.driverId)) ||
        driverRows.find(
          (d) =>
            d.assignedVehicleId === vid &&
            (!d.vehicleAssignedFrom || d.vehicleAssignedFrom <= targetDate) &&
            (!d.vehicleAssignedTo || targetDate <= d.vehicleAssignedTo)
        );
      if (drv) {
        fields.driverId = String(drv.id);
        fields.driverName = `${drv.fullName} S/o ${drv.fatherName}`;
        matchedMasters.driver = {
          id: drv.id,
          value: String(drv.id),
          label: `${drv.fullName} S/o ${drv.fatherName}`,
          rawExtracted: `Auto-fetched from Driver Master (${fields.vehicleNumber} on ${targetDate})`,
          score: 1,
          matchType: 'exact',
          status: 'exact',
          candidates: [
            {
              id: drv.id,
              value: String(drv.id),
              label: `${drv.fullName} S/o ${drv.fatherName}`,
              subLabel: drv.licenceNumber,
              score: 1,
              matchType: 'exact',
            },
          ],
        };
      }
    }

    // 6. Match Supplier / Fuel Pump
    const rawSup = fields.supplierName || fields.pumpName;
    if (rawSup || fields.supplierGstin) {
      let supMatch: MasterMatch | null = null;
      if (fields.supplierGstin) {
        supMatch = buildMasterMatch({
          raw: fields.supplierGstin,
          items: supplierRows,
          getTexts: (s) => [s.gstin],
          getId: (s) => s.id,
          getLabel: (s) => s.supplierName,
          getSubLabel: (s) => s.gstin || s.mobile,
          historyMappings: mappingsByType('supplier'),
          codeMode: true,
        });
      }
      if (!supMatch || (supMatch.status !== 'exact' && supMatch.status !== 'high_confidence')) {
        if (rawSup) {
          supMatch = buildMasterMatch({
            raw: rawSup,
            items: supplierRows,
            getTexts: (s) => [s.supplierName],
            getId: (s) => s.id,
            getLabel: (s) => s.supplierName,
            getSubLabel: (s) => s.gstin || s.mobile,
            historyMappings: mappingsByType('supplier'),
            minCandidateScore: 0.5,
            autoSelectThreshold: 0.74,
          });
        }
      }
      registerMatchResult('supplier', 'supplierId', null, supMatch, 'Supplier');
      if (
        supMatch &&
        (supMatch.status === 'exact' || supMatch.status === 'high_confidence') &&
        params.module === 'diesel' &&
        !fields.pumpName
      ) {
        fields.pumpName = supMatch.label;
      }
    }

    if (fields.pumpName) {
      const pm = buildMasterMatch({
        raw: fields.pumpName,
        items: pumpRefs,
        getTexts: (r) => [r.name, r.code],
        getId: (r) => r.id,
        getLabel: (r) => r.name,
        historyMappings: mappingsByType('pump'),
        minCandidateScore: 0.5,
        autoSelectThreshold: 0.75,
      });
      if (pm && (pm.status === 'exact' || pm.status === 'high_confidence')) {
        matchedMasters.pump = pm;
        fields.pumpName = pm.label;
      }
    }

    // 7. Match Product Name master (without forbidding custom value if not in master)
    if (fields.productName) {
      const pm = buildMasterMatch({
        raw: fields.productName,
        items: productRefs,
        getTexts: (r) => [r.name, r.code],
        getId: (r) => r.id,
        getLabel: (r) => r.name,
        getSubLabel: (r) => r.code || 'Product Master',
        historyMappings: mappingsByType('product'),
        minCandidateScore: 0.52,
        autoSelectThreshold: 0.76,
      });
      if (pm) {
        matchedMasters.product = pm;
        if (pm.status === 'exact' || pm.status === 'high_confidence') {
          fields.productName = pm.label;
        }
      }
    }

    // 8. Match Loading & Destination Station masters
    if (fields.loadingStation) {
      const m = buildMasterMatch({
        raw: fields.loadingStation,
        items: stationRefs,
        getTexts: (r) => [r.name, r.code],
        getId: (r) => r.id,
        getLabel: (r) => r.name,
        getSubLabel: (r) => r.code || 'Station Master',
        historyMappings: mappingsByType('loadingStation'),
        minCandidateScore: 0.52,
        autoSelectThreshold: 0.76,
      });
      if (m) {
        matchedMasters.loadingStation = m;
        if (m.status === 'exact' || m.status === 'high_confidence') {
          fields.loadingStation = m.label;
        }
      }
    }
    if (fields.destinationStation) {
      const m = buildMasterMatch({
        raw: fields.destinationStation,
        items: stationRefs,
        getTexts: (r) => [r.name, r.code],
        getId: (r) => r.id,
        getLabel: (r) => r.name,
        getSubLabel: (r) => r.code || 'Station Master',
        historyMappings: mappingsByType('destinationStation'),
        minCandidateScore: 0.52,
        autoSelectThreshold: 0.76,
      });
      if (m) {
        matchedMasters.destinationStation = m;
        if (m.status === 'exact' || m.status === 'high_confidence') {
          fields.destinationStation = m.label;
        }
      }
    }

    // 9. Expense Category & Purchase Expense Ledger
    if (fields.category) {
      const m = buildMasterMatch({
        raw: fields.category,
        items: expCatRefs,
        getTexts: (r) => [r.name, r.code],
        getId: (r) => r.id,
        getLabel: (r) => r.name,
        minCandidateScore: 0.52,
        autoSelectThreshold: 0.75,
      });
      if (m && (m.status === 'exact' || m.status === 'high_confidence')) {
        matchedMasters.expenseCategory = m;
        fields.category = m.label;
      }
    }

    if (params.module === 'purchase_bill') {
      const itemDescCombined = Array.isArray(fields.items)
        ? fields.items.map((i: any) => i.itemDescription || '').join(' ')
        : '';
      const expAccts = accountRows.filter((a) => a.accountGroup === 'Expense');
      if (itemDescCombined) {
        const lower = itemDescCombined.toLowerCase();
        let targetCode = '5007';
        if (lower.includes('diesel') || lower.includes('fuel') || lower.includes('hsd')) targetCode = '5001';
        else if (lower.includes('repair') || lower.includes('service') || lower.includes('labour') || lower.includes('mechanic')) targetCode = '5003';
        else if (lower.includes('toll') || lower.includes('fastag')) targetCode = '5004';
        else if (lower.includes('insurance') || lower.includes('permit') || lower.includes('rto')) targetCode = '5005';
        const acc = expAccts.find((a) => a.code === targetCode) || expAccts[0];
        if (acc) {
          fields.expenseAccountId = String(acc.id);
          matchedMasters.expenseAccount = {
            id: acc.id,
            value: String(acc.id),
            label: `${acc.code} — ${acc.accountName}`,
            rawExtracted: itemDescCombined.slice(0, 48),
            score: 0.85,
            matchType: 'similar',
            status: 'high_confidence',
            candidates: [],
          };
        }
      }
    }

    // 10. Match Vehicle Type master
    if (fields.vehicleType) {
      const m = buildMasterMatch({
        raw: fields.vehicleType,
        items: vehTypeRefs,
        getTexts: (r) => [r.name, r.code],
        getId: (r) => r.id,
        getLabel: (r) => r.name,
        minCandidateScore: 0.52,
        autoSelectThreshold: 0.76,
      });
      if (m && (m.status === 'exact' || m.status === 'high_confidence')) {
        matchedMasters.vehicleType = m;
        fields.vehicleType = m.label;
      }
    }

    // Auto-calculate netWeight if gross & tare exist and netWeight missing
    if (params.module === 'lr') {
      const gw = Number(fields.grossWeight) || 0;
      const tw = Number(fields.tareWeight) || 0;
      const nw = Number(fields.netWeight) || 0;
      if (nw <= 0 && gw > tw) {
        fields.netWeight = Math.round((gw - tw) * 1000) / 1000;
      }
    }

    // Detect low/unreadable fields + uncertain master matches
    const lowConfKeys = Object.entries(fieldConfidence)
      .filter(([, level]) => level === 'low' || level === 'unreadable')
      .map(([k]) => k);
    const mergedUnreadable = Array.from(new Set([...unreadableFields, ...lowConfKeys]));

    const requiredByModule: Record<OcrModule, string[]> = {
      lr: ['vehicleNumber', 'productName', 'loadingStation', 'destinationStation'],
      purchase_bill: ['supplierName', 'vendorBillNo', 'billDate'],
      diesel: ['vehicleNumber', 'pumpName', 'quantityLitres', 'ratePerLitre'],
      expense: ['vehicleNumber', 'category', 'amount'],
      vehicle: ['registrationNumber', 'ownerName'],
      driver: ['fullName', 'licenceNumber'],
      customer: ['customerName'],
      supplier: ['supplierName'],
    };

    for (const reqKey of requiredByModule[params.module] || []) {
      const val = fields[reqKey];
      if (val === undefined || val === null || val === '' || val === 0) {
        if (!mergedUnreadable.includes(reqKey)) {
          mergedUnreadable.push(reqKey);
        }
        if (!fieldConfidence[reqKey]) {
          fieldConfidence[reqKey] = 'unreadable';
        }
      }
    }

    const hasUncertainMaster = Object.values(matchedMasters).some(
      (mm) => mm.status === 'ambiguous' || mm.status === 'suggested' || mm.status === 'unmatched'
    );

    const dedupWarnings = Array.from(new Set(warnings));
    const needsConfirmation =
      mergedUnreadable.length > 0 || dedupWarnings.length > 0 || hasUncertainMaster;

    return {
      recordIndex: idx,
      sourceFileIndex: srcIdx,
      sourceFileName,
      summary: String(
        rec?.summary || `Extracted ${params.module.replace('_', ' ')} record #${idx + 1}`
      ),
      fields,
      fieldConfidence,
      unreadableFields: mergedUnreadable,
      warnings: dedupWarnings,
      needsConfirmation,
      matchedMasters,
    };
  });

  return {
    records: enrichedRecords,
    model: usedModel,
    filesProcessed: params.files.length,
  };
}

/**
 * Deterministic master-matching helper for LR OCR records (reuses exact same
 * fuzzy matching thresholds, uncertainty flags, and Consignor -> Billing Customer cascade).
 */
export async function matchExtractedLrAgainstMasters(
  companyId: number,
  rawFields: Record<string, any>
): Promise<{
  fields: Record<string, any>;
  matchedMasters: Record<string, MasterMatch>;
  warnings: string[];
  needsConfirmation: boolean;
}> {
  const [vehicleRows, driverRows, customerRows, partyRows, refRows, mappingRows] =
    await Promise.all([
      db.select().from(vehicles).where(eq(vehicles.companyId, companyId)),
      db.select().from(drivers).where(eq(drivers.companyId, companyId)),
      db.select().from(customers).where(eq(customers.companyId, companyId)),
      db.select().from(consignorsConsignees).where(eq(consignorsConsignees.companyId, companyId)),
      db.select().from(referenceMasters).where(eq(referenceMasters.companyId, companyId)),
      db.select().from(ocrMasterMappings).where(eq(ocrMasterMappings.companyId, companyId)),
    ]);

  const fields: Record<string, any> = { ...rawFields };
  const matchedMasters: Record<string, MasterMatch> = {};
  const warnings: string[] = [];
  const mappingsByType = (t: string) => mappingRows.filter((m) => m.masterType === t);

  const register = (
    key: string,
    idKey: string | null,
    labelKey: string | null,
    match: MasterMatch | null,
    entityName: string
  ) => {
    if (!match) return;
    matchedMasters[key] = match;
    if (match.status === 'exact' || match.status === 'high_confidence') {
      if (idKey && match.id !== undefined) fields[idKey] = String(match.id);
      if (labelKey && match.label) fields[labelKey] = match.label;
    } else {
      if (idKey) delete fields[idKey];
      warnings.push(
        `${entityName} "${match.rawExtracted}" requires manual confirmation (${match.status}, score ${Math.round(match.score * 100)}%).`
      );
    }
  };

  if (fields.vehicleNumber) {
    register(
      'vehicle',
      'vehicleId',
      'vehicleNumber',
      buildMasterMatch({
        raw: fields.vehicleNumber,
        items: vehicleRows,
        getTexts: (v) => [v.registrationNumber],
        getId: (v) => v.id,
        getLabel: (v) => v.registrationNumber,
        historyMappings: mappingsByType('vehicle'),
        minCandidateScore: 0.6,
        autoSelectThreshold: 0.88,
        codeMode: true,
      }),
      'Vehicle'
    );
  }

  if (fields.consignorName) {
    const consignorItems = partyRows.filter((p) => p.partyType === 'consignor' || p.partyType === 'both');
    register(
      'consignor',
      'consignorId',
      null,
      buildMasterMatch({
        raw: fields.consignorName,
        items: consignorItems,
        getTexts: (p) => [p.name, p.city ? `${p.name} ${p.city}` : null],
        getId: (p) => p.id,
        getLabel: (p) => p.name,
        historyMappings: mappingsByType('consignor'),
        minCandidateScore: 0.48,
        autoSelectThreshold: 0.84,
      }),
      'Consignor'
    );
  }

  if (fields.consigneeName) {
    const consigneeItems = partyRows.filter((p) => p.partyType === 'consignee' || p.partyType === 'both');
    register(
      'consignee',
      'consigneeId',
      null,
      buildMasterMatch({
        raw: fields.consigneeName,
        items: consigneeItems,
        getTexts: (p) => [p.name, p.city ? `${p.name} ${p.city}` : null],
        getId: (p) => p.id,
        getLabel: (p) => p.name,
        historyMappings: mappingsByType('consignee'),
        minCandidateScore: 0.48,
        autoSelectThreshold: 0.84,
      }),
      'Consignee'
    );
  }

  if (fields.customerName) {
    register(
      'customer',
      'customerId',
      null,
      buildMasterMatch({
        raw: fields.customerName,
        items: customerRows,
        getTexts: (c) => [c.customerName, c.companyName],
        getId: (c) => c.id,
        getLabel: (c) => c.customerName,
        historyMappings: mappingsByType('customer'),
        minCandidateScore: 0.48,
        autoSelectThreshold: 0.84,
      }),
      'Billing Customer'
    );
  } else if (fields.consignorId || fields.consignorName) {
    const matchedConsignor = fields.consignorId
      ? partyRows.find((p) => p.id === Number(fields.consignorId))
      : undefined;
    if (matchedConsignor?.linkedCustomerId) {
      const c = customerRows.find((x) => x.id === matchedConsignor.linkedCustomerId);
      if (c) {
        fields.customerId = String(c.id);
        matchedMasters.customer = {
          id: c.id,
          value: String(c.id),
          label: c.customerName,
          rawExtracted: `Auto-selected from Consignor: ${matchedConsignor.name}`,
          score: 1,
          matchType: 'exact',
          status: 'exact',
          candidates: [{ id: c.id, value: String(c.id), label: c.customerName, score: 1, matchType: 'exact' }],
        };
      }
    }
    if (!fields.customerId) {
      register(
        'customer',
        'customerId',
        null,
        buildMasterMatch({
          raw: matchedConsignor?.name || fields.consignorName,
          items: customerRows,
          getTexts: (c) => [c.customerName, c.companyName],
          getId: (c) => c.id,
          getLabel: (c) => c.customerName,
          historyMappings: mappingsByType('customer'),
          minCandidateScore: 0.48,
          autoSelectThreshold: 0.84,
        }),
        'Billing Customer'
      );
    }
  }

  if (fields.driverName) {
    register(
      'driver',
      'driverId',
      null,
      buildMasterMatch({
        raw: fields.driverName,
        items: driverRows,
        getTexts: (d) => [d.fullName, `${d.fullName} ${d.fatherName}`],
        getId: (d) => d.id,
        getLabel: (d) => `${d.fullName} S/o ${d.fatherName}`,
        historyMappings: mappingsByType('driver'),
        minCandidateScore: 0.52,
        autoSelectThreshold: 0.84,
      }),
      'Driver'
    );
  }

  const productRefs = refRows.filter((r) => r.masterType === 'product');
  if (fields.productName) {
    const pm = buildMasterMatch({
      raw: fields.productName,
      items: productRefs,
      getTexts: (r) => [r.name, r.code],
      getId: (r) => r.id,
      getLabel: (r) => r.name,
      historyMappings: mappingsByType('product'),
      minCandidateScore: 0.52,
      autoSelectThreshold: 0.82,
    });
    if (pm) {
      matchedMasters.product = pm;
      if (pm.status === 'exact' || pm.status === 'high_confidence') fields.productName = pm.label;
    }
  }

  const hasUncertain = Object.values(matchedMasters).some(
    (mm) => mm.status === 'ambiguous' || mm.status === 'suggested' || mm.status === 'unmatched'
  );
  return {
    fields,
    matchedMasters,
    warnings,
    needsConfirmation: hasUncertain || warnings.length > 0,
  };
}
