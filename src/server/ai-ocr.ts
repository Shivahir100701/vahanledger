import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  accounts,
  consignorsConsignees,
  customers,
  drivers,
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

export interface MasterMatch {
  id?: number;
  value: string;
  label: string;
  rawExtracted: string;
  score: number;
  matchType: 'exact' | 'similar';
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

  // @google/genai sometimes embeds JSON inside err.message: {"error":{"code":503,"message":"...","status":"UNAVAILABLE"}}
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

        // Do not retry non-transient auth / invalid key / bad request errors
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
          break; // try next model in chain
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

function normAlphaNum(value: string | null | undefined): string {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function normText(value: string | null | undefined): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function bigrams(str: string): string[] {
  if (str.length < 2) return [str];
  const out: string[] = [];
  for (let i = 0; i < str.length - 1; i++) {
    out.push(str.slice(i, i + 2));
  }
  return out;
}

function diceSimilarity(aRaw: string, bRaw: string): number {
  const a = normText(aRaw);
  const b = normText(bRaw);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 3 && b.includes(a)) return 0.9;
  if (b.length >= 3 && a.includes(b)) return 0.88;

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
  const dice = (2 * overlap) / (aGrams.length + bGrams.length);

  // Token overlap bonus for multi-word transport names (e.g., "Bhansali Engineering Polymers" vs "Bhansali Engg")
  const aTokens = a.split(' ').filter((t) => t.length >= 2);
  const bTokens = b.split(' ').filter((t) => t.length >= 2);
  let tokenMatches = 0;
  for (const at of aTokens) {
    if (bTokens.some((bt) => bt === at || bt.startsWith(at) || at.startsWith(bt))) {
      tokenMatches++;
    }
  }
  const tokenScore =
    aTokens.length > 0 && bTokens.length > 0
      ? tokenMatches / Math.max(aTokens.length, bTokens.length)
      : 0;

  return Math.max(dice, tokenScore * 0.92);
}

function bestCodeMatch<T>(
  raw: string | null | undefined,
  items: T[],
  getCode: (item: T) => string | null | undefined,
  getId: (item: T) => number | undefined,
  getLabel: (item: T) => string
): MasterMatch | null {
  const target = normAlphaNum(raw);
  if (!target || target.length < 4) return null;

  let best: MasterMatch | null = null;
  for (const item of items) {
    const code = normAlphaNum(getCode(item));
    if (!code) continue;
    if (code === target) {
      return {
        id: getId(item),
        value: getId(item) !== undefined ? String(getId(item)) : getLabel(item),
        label: getLabel(item),
        rawExtracted: String(raw),
        score: 1,
        matchType: 'exact',
      };
    }
    // Check last 4 digits + state prefix similarity for Indian vehicle reg numbers (e.g. GJ12BY5651)
    let score = diceSimilarity(target, code);
    if (target.length >= 8 && code.length >= 8 && target.slice(-4) === code.slice(-4) && target.slice(0, 2) === code.slice(0, 2)) {
      score = Math.max(score, 0.86);
    }
    if (score >= 0.72 && (!best || score > best.score)) {
      best = {
        id: getId(item),
        value: getId(item) !== undefined ? String(getId(item)) : getLabel(item),
        label: getLabel(item),
        rawExtracted: String(raw),
        score: Math.round(score * 100) / 100,
        matchType: 'similar',
      };
    }
  }
  return best;
}

function bestNameMatch<T>(
  raw: string | null | undefined,
  items: T[],
  getTexts: (item: T) => Array<string | null | undefined>,
  getId: (item: T) => number | undefined,
  getLabel: (item: T) => string,
  minScore = 0.54
): MasterMatch | null {
  const cleaned = String(raw || '').trim();
  if (cleaned.length < 2) return null;

  let best: MasterMatch | null = null;
  for (const item of items) {
    const candidates = getTexts(item).filter(Boolean) as string[];
    for (const cand of candidates) {
      if (normText(cand) === normText(cleaned)) {
        return {
          id: getId(item),
          value: getId(item) !== undefined ? String(getId(item)) : getLabel(item),
          label: getLabel(item),
          rawExtracted: cleaned,
          score: 1,
          matchType: 'exact',
        };
      }
      const score = diceSimilarity(cleaned, cand);
      if (score >= minScore && (!best || score > best.score)) {
        best = {
          id: getId(item),
          value: getId(item) !== undefined ? String(getId(item)) : getLabel(item),
          label: getLabel(item),
          rawExtracted: cleaned,
          score: Math.round(score * 100) / 100,
          matchType: 'similar',
        };
      }
    }
  }
  return best;
}

const MODULE_SCHEMAS: Record<OcrModule, string> = {
  lr: `{
    "lrNumber": "string or empty if not printed",
    "lrDate": "YYYY-MM-DD",
    "vehicleNumber": "string e.g. GJ-12-BY-5651",
    "driverName": "string",
    "customerName": "string (billing/payable party)",
    "consignorName": "string (sender/loading plant)",
    "consigneeName": "string (receiver/unloading plant)",
    "productName": "string (commodity/chemical/cargo)",
    "loadingStation": "string (from station/city)",
    "destinationStation": "string (to station/city)",
    "grossWeight": number (in MT, convert KG by dividing by 1000 if > 1000),
    "tareWeight": number (in MT),
    "netWeight": number (in MT),
    "freightRate": number (per MT or lump sum in INR),
    "gstRate": number (default 5 or 12 if mentioned),
    "poNumber": "string",
    "freightOrderNumber": "string",
    "gatePassNumber": "string",
    "vesselDetails": "string",
    "terminalJetty": "string",
    "tankNumber": "string",
    "billOfEntry": "string",
    "remarks": "string"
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

  // Fetch company masters from PostgreSQL for AI context hints AND deterministic matching
  const [
    vehicleRows,
    driverRows,
    customerRows,
    partyRows,
    supplierRows,
    refRows,
    accountRows,
  ] = await Promise.all([
    db.select().from(vehicles).where(eq(vehicles.companyId, cid)),
    db.select().from(drivers).where(eq(drivers.companyId, cid)),
    db.select().from(customers).where(eq(customers.companyId, cid)),
    db.select().from(consignorsConsignees).where(eq(consignorsConsignees.companyId, cid)),
    db.select().from(suppliers).where(eq(suppliers.companyId, cid)),
    db.select().from(referenceMasters).where(eq(referenceMasters.companyId, cid)),
    db.select().from(accounts).where(eq(accounts.companyId, cid)),
  ]);

  const productRefs = refRows.filter((r) => r.masterType === 'product');
  const stationRefs = refRows.filter((r) => r.masterType === 'station');
  const pumpRefs = refRows.filter((r) => r.masterType === 'fuel_pump');
  const expCatRefs = refRows.filter((r) => r.masterType === 'expense_category');
  const vehTypeRefs = refRows.filter((r) => r.masterType === 'vehicle_type');

  const masterHints = {
    vehicles: vehicleRows.slice(0, 60).map((v) => v.registrationNumber),
    customers: customerRows.slice(0, 60).map((c) => c.customerName),
    consignorsConsignees: partyRows.slice(0, 60).map((p) => p.name),
    suppliers: supplierRows.slice(0, 60).map((s) => s.supplierName),
    drivers: driverRows.slice(0, 60).map((d) => d.fullName),
    products: productRefs.slice(0, 60).map((p) => p.name),
    stations: stationRefs.slice(0, 60).map((s) => s.name),
    pumps: pumpRefs.slice(0, 40).map((p) => p.name),
    expenseCategories: expCatRefs.slice(0, 40).map((e) => e.name),
  };

  const systemInstruction = `You are a precision Indian Transport & Logistics Document OCR Extraction Engine for "${params.companyName}".
Your job is to accurately transcribe data from uploaded transport documents (LRs, weighbridge slips, loading memos, vendor GST tax invoices, diesel pump slips, toll/repair receipts, RTO RC/Insurance/Permit papers, Driving Licences, GST certificates).

CRITICAL RULES:
1. Read EVERY uploaded file (indexed 0 to ${params.files.length - 1}). If a single image or multi-page PDF contains MULTIPLE separate slips, LRs, or bills, emit a separate object in "records" for EACH distinct record!
2. NEVER hallucinate or guess illegible text. If a field is blurry, torn, cut off, dark, handwritten unclearly, or missing from the document:
   - Leave the field empty ("") or 0 as appropriate (or include your tentative reading if partially legible),
   - Mark that field key in "fieldConfidence" as "unreadable" or "low",
   - Add that exact field key to "unreadableFields",
   - Add a clear, concise explanation in "warnings" asking the operator to confirm or manually enter that value.
3. Convert Indian dates (DD/MM/YYYY, DD-MM-YYYY, DD.MM.YY) strictly into ISO YYYY-MM-DD format.
4. For weights on Indian weighbridge slips / LRs: if weights are printed in KG (e.g. 35670 kg, 12500 kg), convert to Metric Tonnes (MT) by dividing by 1000 (35.670, 12.500). If already in MT (e.g. 24.850), keep as MT.
5. Output ONLY valid JSON matching this exact envelope:
{
  "records": [
    {
      "sourceFileIndex": 0,
      "sourceFileName": "filename.jpg",
      "summary": "Brief 1-line summary of what was read",
      "fields": ${MODULE_SCHEMAS[params.module]},
      "fieldConfidence": { "fieldName": "high | medium | low | unreadable" },
      "unreadableFields": ["fieldName1"],
      "warnings": ["Warning asking operator to verify or manually enter any unclear value"]
    }
  ]
}`;

  // Split large multi-file uploads into small batches of up to 2 files to improve reliability and speed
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

Existing Company Master Reference Hints (use exact spelling ONLY when the document actually matches/refers to it; do NOT invent a match if the document says something different):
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

  // Run deterministic server-side fuzzy matching against company masters
  const enrichedRecords: OcrExtractedRecord[] = rawRecords.map((rec, idx) => {
    const fields: Record<string, any> = rec?.fields && typeof rec.fields === 'object' ? { ...rec.fields } : {};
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
    const sourceFileName = params.files[srcIdx]?.fileName || String(rec?.sourceFileName || `Document ${idx + 1}`);

    // 1. Match Vehicle by registration number
    const rawVeh = fields.vehicleNumber || fields.registrationNumber;
    if (rawVeh) {
      const m = bestCodeMatch(
        rawVeh,
        vehicleRows,
        (v) => v.registrationNumber,
        (v) => v.id,
        (v) => v.registrationNumber
      );
      if (m) {
        matchedMasters.vehicle = m;
        fields.vehicleId = String(m.id);
        fields.vehicleNumber = m.label;
      }
    }

    // 2. Match Driver
    if (fields.driverName) {
      const m = bestNameMatch(
        fields.driverName,
        driverRows,
        (d) => [d.fullName, `${d.fullName} ${d.fatherName}`],
        (d) => d.id,
        (d) => `${d.fullName} S/o ${d.fatherName}`
      );
      if (m) {
        matchedMasters.driver = m;
        fields.driverId = String(m.id);
      }
    }

    // 3. Match Customer (by GSTIN first, then name)
    if (fields.customerName || fields.gstin) {
      const gstMatch = fields.gstin
        ? bestCodeMatch(
            fields.gstin,
            customerRows,
            (c) => c.gstin,
            (c) => c.id,
            (c) => c.customerName
          )
        : null;
      const nameMatch =
        gstMatch ||
        bestNameMatch(
          fields.customerName,
          customerRows,
          (c) => [c.customerName, c.companyName],
          (c) => c.id,
          (c) => c.customerName
        );
      if (nameMatch) {
        matchedMasters.customer = nameMatch;
        fields.customerId = String(nameMatch.id);
      }
    }

    // 4. Match Consignor & Consignee
    if (fields.consignorName) {
      const m = bestNameMatch(
        fields.consignorName,
        partyRows.filter((p) => p.partyType === 'consignor' || p.partyType === 'both'),
        (p) => [p.name, p.city],
        (p) => p.id,
        (p) => p.name
      );
      if (m) {
        matchedMasters.consignor = m;
        fields.consignorId = String(m.id);
        // If customer wasn't matched directly, inherit linkedCustomerId if present!
        if (!fields.customerId) {
          const party = partyRows.find((p) => p.id === m.id);
          if (party?.linkedCustomerId) {
            const linkedCust = customerRows.find((c) => c.id === party.linkedCustomerId);
            if (linkedCust) {
              fields.customerId = String(linkedCust.id);
              matchedMasters.customer = {
                id: linkedCust.id,
                value: String(linkedCust.id),
                label: linkedCust.customerName,
                rawExtracted: `Linked to ${m.label}`,
                score: m.score,
                matchType: 'similar',
              };
            }
          }
        }
      }
    }

    if (fields.consigneeName) {
      const m = bestNameMatch(
        fields.consigneeName,
        partyRows.filter((p) => p.partyType === 'consignee' || p.partyType === 'both'),
        (p) => [p.name, p.city],
        (p) => p.id,
        (p) => p.name
      );
      if (m) {
        matchedMasters.consignee = m;
        fields.consigneeId = String(m.id);
      }
    }

    // 5. Match Supplier / Fuel Pump
    const rawSup = fields.supplierName || fields.pumpName;
    if (rawSup || fields.supplierGstin) {
      const gstMatch = fields.supplierGstin
        ? bestCodeMatch(
            fields.supplierGstin,
            supplierRows,
            (s) => s.gstin,
            (s) => s.id,
            (s) => s.supplierName
          )
        : null;
      const nameMatch =
        gstMatch ||
        bestNameMatch(
          rawSup,
          supplierRows,
          (s) => [s.supplierName],
          (s) => s.id,
          (s) => s.supplierName
        );
      if (nameMatch) {
        matchedMasters.supplier = nameMatch;
        fields.supplierId = String(nameMatch.id);
        if (params.module === 'diesel' && !fields.pumpName) {
          fields.pumpName = nameMatch.label;
        }
      }
    }

    // Also match Fuel Pump reference master
    if (fields.pumpName) {
      const pm = bestNameMatch(
        fields.pumpName,
        pumpRefs,
        (r) => [r.name, r.code],
        (r) => r.id,
        (r) => r.name
      );
      if (pm) {
        matchedMasters.pump = pm;
        fields.pumpName = pm.label;
      }
    }

    // 6. Match Product Name master
    if (fields.productName) {
      const m = bestNameMatch(
        fields.productName,
        productRefs,
        (r) => [r.name, r.code],
        (r) => r.id,
        (r) => r.name
      );
      if (m) {
        matchedMasters.product = m;
        fields.productName = m.label;
      }
    }

    // 7. Match Loading & Destination Station masters
    if (fields.loadingStation) {
      const m = bestNameMatch(
        fields.loadingStation,
        stationRefs,
        (r) => [r.name, r.code],
        (r) => r.id,
        (r) => r.name
      );
      if (m) {
        matchedMasters.loadingStation = m;
        fields.loadingStation = m.label;
      }
    }
    if (fields.destinationStation) {
      const m = bestNameMatch(
        fields.destinationStation,
        stationRefs,
        (r) => [r.name, r.code],
        (r) => r.id,
        (r) => r.name
      );
      if (m) {
        matchedMasters.destinationStation = m;
        fields.destinationStation = m.label;
      }
    }

    // 8. Match Expense Category & Expense Ledger
    if (fields.category) {
      const m = bestNameMatch(
        fields.category,
        expCatRefs,
        (r) => [r.name, r.code],
        (r) => r.id,
        (r) => r.name
      );
      if (m) {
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
        let targetCode = '5007'; // Tyres, Spares & Workshop Purchases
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
          };
        }
      }
    }

    // 9. Match Vehicle Type master
    if (fields.vehicleType) {
      const m = bestNameMatch(
        fields.vehicleType,
        vehTypeRefs,
        (r) => [r.name, r.code],
        (r) => r.id,
        (r) => r.name
      );
      if (m) {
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

    // Detect low/unreadable fields
    const lowConfKeys = Object.entries(fieldConfidence)
      .filter(([, level]) => level === 'low' || level === 'unreadable')
      .map(([k]) => k);
    const mergedUnreadable = Array.from(new Set([...unreadableFields, ...lowConfKeys]));

    // Check essential fields per module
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

    const needsConfirmation = mergedUnreadable.length > 0 || warnings.length > 0;

    return {
      recordIndex: idx,
      sourceFileIndex: srcIdx,
      sourceFileName,
      summary: String(rec?.summary || `Extracted ${params.module.replace('_', ' ')} record #${idx + 1}`),
      fields,
      fieldConfidence,
      unreadableFields: mergedUnreadable,
      warnings,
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
