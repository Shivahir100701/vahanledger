import {
  BpclSmartFleetAdapter,
  BpclTransactionInput,
  ConnectorEnvReadiness,
  parseFlexibleTimestamp,
  parseNumericCell,
  parseTabularFile,
  sanitizeCsvValue,
} from './types.ts';

export function getBpclSmartFleetEnvReadiness(): ConnectorEnvReadiness {
  const apiRequired = ['BPCL_SMARTFLEET_API_URL', 'BPCL_SMARTFLEET_API_KEY'];
  const sftpRequired = ['BPCL_SFTP_HOST', 'BPCL_SFTP_USER'];
  const apiConfigured = apiRequired.filter((k) => Boolean((process.env[k] || '').trim()));
  const sftpConfigured = sftpRequired.filter((k) => Boolean((process.env[k] || '').trim()));
  const liveReady = apiConfigured.length === apiRequired.length || sftpConfigured.length === sftpRequired.length;
  const configuredEnvVars = [...apiConfigured, ...sftpConfigured];
  const missingEnvVars = liveReady
    ? []
    : apiRequired.filter((k) => !(process.env[k] || '').trim());

  return {
    providerType: 'bpcl_smartfleet',
    liveReady,
    configuredEnvVars,
    missingEnvVars,
    securityNotes:
      'BPCL SmartFleet corporate API / SFTP credentials must reside only in backend environment variables. Use the working BPCL SmartFleet MIS Excel/CSV Importer now until BPCL API/SFTP onboarding is completed.',
  };
}

export class BpclSmartFleetApiAdapter implements BpclSmartFleetAdapter {
  readonly providerName = 'BPCL SmartFleet Corporate API / SFTP (Onboarding Ready)';
  readonly mode = 'LIVE' as const;

  getReadiness(): ConnectorEnvReadiness {
    return getBpclSmartFleetEnvReadiness();
  }

  async fetchTransactions(): Promise<BpclTransactionInput[]> {
    const readiness = this.getReadiness();
    if (!readiness.liveReady) {
      throw new Error(
        `BPCL SmartFleet API/SFTP is not yet configured (missing: ${readiness.missingEnvVars.join(', ')}). Use the working BPCL SmartFleet MIS Excel/CSV Importer or MOCK mode until BPCL corporate onboarding is complete.`
      );
    }
    throw new Error(
      'BPCL SmartFleet live API/SFTP endpoints are intentionally not fabricated. Wire the official BPCL SmartFleet corporate specification here once provisioned, or continue using the Excel/CSV MIS Importer.'
    );
  }
}

export class MockBpclSmartFleetAdapter implements BpclSmartFleetAdapter {
  readonly providerName = 'BPCL SmartFleet Mock Simulator (Explicit MOCK Mode)';
  readonly mode = 'MOCK' as const;

  getReadiness(): ConnectorEnvReadiness {
    return getBpclSmartFleetEnvReadiness();
  }

  async fetchTransactions(params: {
    companyId: number;
    fromDate: string;
    toDate: string;
  }): Promise<BpclTransactionInput[]> {
    return [
      {
        vehicleRegRaw: 'MH-46-BB-4821',
        driverNameRaw: 'Ramesh Yadav',
        cardNumber: 'BPCL-SF-7004821',
        fuelStationName: 'BPCL Express Fuel Point — Khalapur',
        stationCity: 'Khalapur',
        stationLat: 18.8295,
        stationLng: 73.2801,
        txnTimestamp: new Date(`${params.fromDate}T10:35:00+05:30`),
        quantityLitres: 140,
        ratePerLitre: 91.5,
        totalAmount: 12810,
        externalTxnId: `MOCK-BPCL-${params.companyId}-${params.fromDate}-01`,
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

export async function parseBpclSmartFleetStatement(params: {
  fileName: string;
  fileBase64?: string;
  csvText?: string;
}): Promise<{
  transactions: BpclTransactionInput[];
  skippedRows: Array<{ rowNumber: number; reason: string }>;
}> {
  const rawRows = await parseTabularFile(params);
  const transactions: BpclTransactionInput[] = [];
  const skippedRows: Array<{ rowNumber: number; reason: string }> = [];

  rawRows.forEach((row, idx) => {
    const rowNumber = idx + 2;
    const vehicleRegRaw = sanitizeCsvValue(
      pickColumn(row, [
        'Vehicle Number',
        'Vehicle No',
        'Vehicle Reg No',
        'Registration Number',
        'Fleet Vehicle',
        'VRN',
      ])
    );
    const fuelStationName = sanitizeCsvValue(
      pickColumn(row, [
        'Fuel Station',
        'Fuel Station Name',
        'Outlet Name',
        'RO Name',
        'Dealer Name',
        'Pump Name',
      ])
    );
    const rawTime = pickColumn(row, [
      'Transaction Date Time',
      'Transaction Date & Time',
      'Txn Date Time',
      'Txn Timestamp',
      'Timestamp',
      'Billing Date',
      'Date',
    ]);
    const litres = parseNumericCell(
      pickColumn(row, ['Litres', 'Quantity', 'Qty', 'Volume', 'Fuel Qty', 'Qty (Ltr)'])
    );
    let rate = parseNumericCell(
      pickColumn(row, ['Rate', 'Rate Per Litre', 'Unit Price', 'RSP', 'Price/Ltr'])
    );
    let totalAmount = parseNumericCell(
      pickColumn(row, ['Total Amount', 'Amount', 'Net Amount', 'Invoice Amount', 'Value'])
    );

    if (totalAmount <= 0 && litres > 0 && rate > 0) {
      totalAmount = Math.round(litres * rate * 100) / 100;
    }
    if (rate <= 0 && litres > 0 && totalAmount > 0) {
      rate = Math.round((totalAmount / litres) * 100) / 100;
    }

    const externalTxnId = sanitizeCsvValue(
      pickColumn(row, [
        'Invoice / Txn ID',
        'Invoice No',
        'Invoice Number',
        'Transaction ID',
        'Txn ID',
        'Slip No',
        'Batch Txn ID',
        'Ref No',
      ])
    );

    if (!vehicleRegRaw) {
      skippedRows.push({ rowNumber, reason: 'Missing Vehicle Number' });
      return;
    }
    if (!fuelStationName) {
      skippedRows.push({ rowNumber, reason: 'Missing Fuel Station / Outlet Name' });
      return;
    }
    const txnTimestamp = parseFlexibleTimestamp(rawTime);
    if (!txnTimestamp) {
      skippedRows.push({ rowNumber, reason: `Invalid Transaction Timestamp "${String(rawTime ?? '')}"` });
      return;
    }
    if (litres <= 0 || totalAmount <= 0) {
      skippedRows.push({ rowNumber, reason: 'Litres and Total Amount must both be greater than 0' });
      return;
    }
    if (!externalTxnId) {
      skippedRows.push({ rowNumber, reason: 'Missing Invoice / Txn ID (required for duplicate prevention)' });
      return;
    }

    const driverNameRaw =
      sanitizeCsvValue(pickColumn(row, ['Driver Name', 'Driver', 'Card Holder'])) || null;
    const cardNumber =
      sanitizeCsvValue(pickColumn(row, ['Card Number', 'Card No', 'SmartFleet Card'])) || null;
    const stationCity =
      sanitizeCsvValue(pickColumn(row, ['City', 'Station City', 'Location'])) || null;
    const rawLat = pickColumn(row, ['Latitude', 'Station Lat', 'Lat']);
    const rawLng = pickColumn(row, ['Longitude', 'Station Lng', 'Lng', 'Lon']);
    const latNum = rawLat !== undefined && rawLat !== '' ? Number(rawLat) : null;
    const lngNum = rawLng !== undefined && rawLng !== '' ? Number(rawLng) : null;

    transactions.push({
      vehicleRegRaw,
      driverNameRaw,
      cardNumber,
      fuelStationName,
      stationCity,
      stationLat: latNum !== null && Number.isFinite(latNum) ? latNum : null,
      stationLng: lngNum !== null && Number.isFinite(lngNum) ? lngNum : null,
      txnTimestamp,
      quantityLitres: Math.round(litres * 100) / 100,
      ratePerLitre: Math.round(rate * 100) / 100,
      totalAmount: Math.round(totalAmount * 100) / 100,
      externalTxnId,
      sourceMode: 'CSV_IMPORT',
      rawPayload: row,
    });
  });

  return { transactions, skippedRows };
}

export const BPCL_SMARTFLEET_SAMPLE_CSV = [
  'Invoice / Txn ID,Vehicle Number,Driver Name,Card Number,Fuel Station,City,Transaction Date Time,Litres,Rate,Total Amount,Latitude,Longitude',
  'BPCLSF20261202001,MH-46-BB-4821,Ramesh Yadav,BPCL-SF-7004821,BPCL Express Fuel Point Khalapur,Khalapur,2026-12-02 10:35:00,140.00,91.50,12810.00,18.8295,73.2801',
  'BPCLSF20261202002,MH-46-BB-4821,Ramesh Yadav,BPCL-SF-7004821,BPCL Highway Bunk Chakan,Pune,2026-12-02 14:10:00,85.00,91.80,7803.00,18.7582,73.8511',
].join('\n');
