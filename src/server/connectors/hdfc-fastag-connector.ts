import {
  ConnectorEnvReadiness,
  FastagTransactionInput,
  HdfcFastagAdapter,
  parseFlexibleTimestamp,
  parseNumericCell,
  parseTabularFile,
  sanitizeCsvValue,
} from './types.ts';

export function getHdfcFastagEnvReadiness(): ConnectorEnvReadiness {
  const required = [
    'HDFC_FASTAG_API_URL',
    'HDFC_FASTAG_CLIENT_ID',
    'HDFC_FASTAG_CERT_PATH',
    'HDFC_FASTAG_KEY_PATH',
    'HDFC_FASTAG_ENCRYPTION_KEY',
  ];
  const configuredEnvVars = required.filter((k) => Boolean((process.env[k] || '').trim()));
  const missingEnvVars = required.filter((k) => !(process.env[k] || '').trim());
  return {
    providerType: 'hdfc_fastag',
    liveReady: missingEnvVars.length === 0,
    configuredEnvVars,
    missingEnvVars,
    securityNotes:
      'HDFC Bank Corporate FASTag API requires CA-signed SSL certificate (mTLS), whitelisted static server IP, and encrypted payloads. Use the HDFC Corporate FASTag Excel/CSV Importer now until HDFC API onboarding is complete.',
  };
}

export class HdfcCorporateApiAdapter implements HdfcFastagAdapter {
  readonly providerName = 'HDFC Bank Corporate FASTag API (mTLS Ready)';
  readonly mode = 'LIVE' as const;

  getReadiness(): ConnectorEnvReadiness {
    return getHdfcFastagEnvReadiness();
  }

  async fetchTransactions(): Promise<FastagTransactionInput[]> {
    const readiness = this.getReadiness();
    if (!readiness.liveReady) {
      throw new Error(
        `HDFC Bank Corporate FASTag API is not yet configured (missing: ${readiness.missingEnvVars.join(', ')}). Use the working HDFC Corporate FASTag Excel/CSV Importer or MOCK mode until HDFC corporate API onboarding & mTLS certificates are provisioned.`
      );
    }
    throw new Error(
      'HDFC Bank Corporate FASTag API endpoints and encrypted payload schemas must be wired directly from the official HDFC Bank Corporate API onboarding kit — never fabricated. Use the Excel/CSV importer or wire the official encrypted client here.'
    );
  }
}

export class MockHdfcFastagAdapter implements HdfcFastagAdapter {
  readonly providerName = 'HDFC FASTag Mock Simulator (Explicit MOCK Mode)';
  readonly mode = 'MOCK' as const;

  getReadiness(): ConnectorEnvReadiness {
    return getHdfcFastagEnvReadiness();
  }

  async fetchTransactions(params: {
    companyId: number;
    fromDate: string;
    toDate: string;
  }): Promise<FastagTransactionInput[]> {
    return [
      {
        vehicleRegRaw: 'MH-46-BB-4821',
        tagId: 'HDFC-FT-904821',
        tollPlazaName: 'Khalapur Toll Plaza (Mumbai-Pune Expressway)',
        tollPlazaLat: 18.8312,
        tollPlazaLng: 73.2856,
        laneDirection: 'Pune Bound',
        txnTimestamp: new Date(`${params.fromDate}T10:15:00+05:30`),
        amount: 645,
        externalTxnId: `MOCK-HDFC-FT-${params.companyId}-${params.fromDate}-01`,
        sourceMode: 'MOCK',
        rawPayload: { simulated: true },
      },
    ];
  }
}

function pickColumn(row: Record<string, unknown>, candidates: string[]): unknown {
  const entries = Object.entries(row);
  for (const cand of candidates) {
    const normCand = cand.toLowerCase().replace(/[^a-z0-9]/g, '');
    const match = entries.find(
      ([k]) => k.toLowerCase().replace(/[^a-z0-9]/g, '') === normCand
    );
    if (match && match[1] !== '' && match[1] !== null && match[1] !== undefined) {
      return match[1];
    }
  }
  for (const cand of candidates) {
    const normCand = cand.toLowerCase().replace(/[^a-z0-9]/g, '');
    const match = entries.find(([k]) =>
      k.toLowerCase().replace(/[^a-z0-9]/g, '').includes(normCand)
    );
    if (match && match[1] !== '' && match[1] !== null && match[1] !== undefined) {
      return match[1];
    }
  }
  return undefined;
}

export async function parseHdfcFastagStatement(params: {
  fileName: string;
  fileBase64?: string;
  csvText?: string;
}): Promise<{
  transactions: FastagTransactionInput[];
  skippedRows: Array<{ rowNumber: number; reason: string }>;
}> {
  const rawRows = await parseTabularFile(params);
  const transactions: FastagTransactionInput[] = [];
  const skippedRows: Array<{ rowNumber: number; reason: string }> = [];

  rawRows.forEach((row, idx) => {
    const rowNumber = idx + 2;
    const vehicleRegRaw = sanitizeCsvValue(
      pickColumn(row, [
        'Vehicle Number',
        'Vehicle No',
        'Vehicle Reg No',
        'Registration Number',
        'VRN',
        'Vehicle',
      ])
    );
    const tollPlazaName = sanitizeCsvValue(
      pickColumn(row, [
        'Toll Plaza',
        'Toll Plaza Name',
        'Plaza Name',
        'Plaza',
        'Description',
        'Narration',
      ])
    );
    const rawTime = pickColumn(row, [
      'Transaction Date Time',
      'Transaction Date & Time',
      'Reader Read Time',
      'Txn Timestamp',
      'Timestamp',
      'Transaction Date',
      'Date',
    ]);
    const rawAmount = pickColumn(row, [
      'Amount',
      'Toll Fare',
      'Transaction Amount',
      'Debit Amount',
      'Txn Amount',
      'Fare',
    ]);
    const externalTxnId = sanitizeCsvValue(
      pickColumn(row, [
        'Transaction ID',
        'Unique Transaction ID',
        'Txn ID',
        'Txn Ref No',
        'Reference Number',
        'Seq No',
        'Unique Ref No',
      ])
    );

    if (!vehicleRegRaw) {
      skippedRows.push({ rowNumber, reason: 'Missing Vehicle Number' });
      return;
    }
    if (!tollPlazaName) {
      skippedRows.push({ rowNumber, reason: 'Missing Toll Plaza Name' });
      return;
    }
    const txnTimestamp = parseFlexibleTimestamp(rawTime);
    if (!txnTimestamp) {
      skippedRows.push({ rowNumber, reason: `Invalid Transaction Timestamp "${String(rawTime ?? '')}"` });
      return;
    }
    const amount = parseNumericCell(rawAmount);
    if (amount <= 0) {
      skippedRows.push({ rowNumber, reason: `Non-positive Amount "${String(rawAmount ?? '')}"` });
      return;
    }
    if (!externalTxnId) {
      skippedRows.push({ rowNumber, reason: 'Missing Transaction ID (required for duplicate prevention)' });
      return;
    }

    const tagId = sanitizeCsvValue(pickColumn(row, ['Tag ID', 'FASTag ID', 'EPC', 'Tag Number'])) || null;
    const laneDirection = sanitizeCsvValue(pickColumn(row, ['Lane Direction', 'Lane', 'Direction'])) || null;
    const rawLat = pickColumn(row, ['Latitude', 'Plaza Lat', 'Lat']);
    const rawLng = pickColumn(row, ['Longitude', 'Plaza Lng', 'Lng', 'Lon']);
    const latNum = rawLat !== undefined && rawLat !== '' ? Number(rawLat) : null;
    const lngNum = rawLng !== undefined && rawLng !== '' ? Number(rawLng) : null;

    transactions.push({
      vehicleRegRaw,
      tagId,
      tollPlazaName,
      tollPlazaLat: latNum !== null && Number.isFinite(latNum) ? latNum : null,
      tollPlazaLng: lngNum !== null && Number.isFinite(lngNum) ? lngNum : null,
      laneDirection,
      txnTimestamp,
      amount: Math.round(amount * 100) / 100,
      externalTxnId,
      sourceMode: 'CSV_IMPORT',
      rawPayload: row,
    });
  });

  return { transactions, skippedRows };
}

export const HDFC_FASTAG_SAMPLE_CSV = [
  'Transaction ID,Vehicle Number,Tag ID,Toll Plaza Name,Transaction Date Time,Amount,Lane Direction,Latitude,Longitude',
  'HDFCFT20261202001,MH-46-BB-4821,HDFC-FT-904821,Khalapur Toll Plaza,2026-12-02 10:15:00,645.00,Pune Bound,18.8312,73.2856',
  'HDFCFT20261202002,MH-46-BB-4821,HDFC-FT-904821,Talegaon Toll Plaza,2026-12-02 11:30:00,480.00,Pune Bound,18.7351,73.6758',
].join('\n');
