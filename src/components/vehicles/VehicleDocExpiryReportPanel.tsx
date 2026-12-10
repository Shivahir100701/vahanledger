import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Filter,
  Loader2,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { apiRequest, exportStructuredCsv, formatINR } from '../../lib/api';
import { navigateToEdit } from '../../lib/navigation';
import { useAuth } from '../../context/AuthContext';
import {
  DocExpiryStatus,
  VehicleDocExpiryReportResponse,
  VehicleDocExpiryReportRow,
} from '../../shared/vehicle-docs-types';
import { downloadVehicleDocFile, VehicleDocPreviewModal } from './VehicleDocPreviewModal';

function neutralizeCsvFormula(val: string | number | null | undefined): string | number {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') return val;
  const s = String(val);
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function formatDaysLabel(daysRemaining: number | null): string {
  if (daysRemaining === null) return 'Not Set';
  if (daysRemaining < 0) return `Overdue ${Math.abs(daysRemaining)}d`;
  if (daysRemaining === 0) return 'Expires Today';
  return `${daysRemaining}d left`;
}

function formatStatusLabel(status: DocExpiryStatus): string {
  switch (status) {
    case 'expired':
      return 'Expired';
    case 'expiring_soon':
      return 'Expiring Soon';
    case 'valid':
      return 'Valid';
    default:
      return 'Not Set';
  }
}

export function VehicleDocExpiryReportPanel() {
  const { erp, hasPermission } = useAuth();
  const [data, setData] = useState<VehicleDocExpiryReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [vehicleFilter, setVehicleFilter] = useState<string>('all');
  const [docTypeFilter, setDocTypeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'expired' | 'expiring_soon' | 'valid'>(
    'all'
  );

  // Preview / Download states
  const [previewDoc, setPreviewDoc] = useState<{ docId: number; title: string } | null>(null);
  const [downloadingDocId, setDownloadingDocId] = useState<number | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);

  const loadReport = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiRequest<VehicleDocExpiryReportResponse>('/api/vehicle-docs/report');
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Failed to load Vehicle Document Expiry Report');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (erp?.activeCompany.id) {
      loadReport();
    }
  }, [erp?.activeCompany.id, loadReport]);

  const filteredRows = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.rows.filter((row) => {
      if (vehicleFilter !== 'all' && String(row.vehicleId) !== vehicleFilter) return false;
      if (docTypeFilter !== 'all') {
        const matchesId =
          row.documentTypeId !== null && String(row.documentTypeId) === docTypeFilter;
        const matchesCode = row.documentType.toLowerCase() === docTypeFilter.toLowerCase();
        if (!matchesId && !matchesCode) return false;
      }
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (q) {
        const hay = [
          row.registrationNumber,
          row.vehicleType,
          row.documentName,
          row.agency,
          row.description,
          row.expiryDate,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, searchQuery, vehicleFilter, docTypeFilter, statusFilter]);

  const filteredSummary = useMemo(() => {
    let expired = 0;
    let expiringSoon = 0;
    let valid = 0;
    let totalRenewal = 0;
    let withPdf = 0;
    for (const r of filteredRows) {
      if (r.status === 'expired') expired += 1;
      else if (r.status === 'expiring_soon') expiringSoon += 1;
      else if (r.status === 'valid') valid += 1;
      totalRenewal += Number(r.renewalAmount || 0);
      if (r.attachmentDocId) withPdf += 1;
    }
    return {
      total: filteredRows.length,
      expired,
      expiringSoon,
      valid,
      totalRenewal,
      withPdf,
    };
  }, [filteredRows]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    vehicleFilter !== 'all' ||
    docTypeFilter !== 'all' ||
    statusFilter !== 'all';

  const handleResetFilters = () => {
    setSearchQuery('');
    setVehicleFilter('all');
    setDocTypeFilter('all');
    setStatusFilter('all');
  };

  const handleExportCsv = () => {
    if (!filteredRows.length) return;
    const todayStr = new Date().toISOString().slice(0, 10);
    exportStructuredCsv<VehicleDocExpiryReportRow>(
      `vehicle-document-expiry-report-${todayStr}.csv`,
      filteredRows,
      [
        { label: 'Vehicle No.', value: (r) => neutralizeCsvFormula(r.registrationNumber) },
        { label: 'Vehicle Type', value: (r) => neutralizeCsvFormula(r.vehicleType) },
        { label: 'Document Name', value: (r) => neutralizeCsvFormula(r.documentName) },
        { label: 'Agency', value: (r) => neutralizeCsvFormula(r.agency || '-') },
        { label: 'Start Date', value: (r) => r.startDate || '-' },
        { label: 'Expiry Date', value: (r) => r.expiryDate || '-' },
        { label: 'Days Remaining / Overdue', value: (r) => formatDaysLabel(r.daysRemaining) },
        { label: 'Renewal Amount (INR)', value: (r) => Number(r.renewalAmount || 0).toFixed(2) },
        { label: 'Status', value: (r) => formatStatusLabel(r.status) },
        { label: 'Expiry KM', value: (r) => neutralizeCsvFormula(r.expiryKm || '-') },
        { label: 'Expiry Hours', value: (r) => neutralizeCsvFormula(r.expiryHours || '-') },
        { label: 'Description', value: (r) => neutralizeCsvFormula(r.description || '') },
        {
          label: 'Attached File',
          value: (r) => neutralizeCsvFormula(r.attachmentFileName || 'None'),
        },
      ]
    );
  };

  const handleExportPdf = () => {
    if (!filteredRows.length) return;
    try {
      setExportingPdf(true);
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const pageW = doc.internal.pageSize.getWidth();
      const pageH = doc.internal.pageSize.getHeight();
      const marginX = 12;

      const companyName = erp?.activeCompany.name || 'VahanLedger Transport ERP';
      const generatedAt = new Date().toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      });

      const drawHeader = (pageNo: number) => {
        doc.setFillColor(15, 23, 42);
        doc.rect(0, 0, pageW, 20, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        doc.text(`${companyName} — Vehicle Document Expiry Report`, marginX, 9.5);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.text(
          `Generated: ${generatedAt}  |  Records: ${filteredSummary.total}  |  Expired: ${filteredSummary.expired}  |  Expiring Soon: ${filteredSummary.expiringSoon}  |  Valid: ${filteredSummary.valid}  |  Total Renewal: Rs. ${filteredSummary.totalRenewal.toLocaleString('en-IN')}`,
          marginX,
          15.8
        );
        doc.text(`Page ${pageNo}`, pageW - marginX, 9.5, { align: 'right' });
      };

      const cols = [
        { label: 'Vehicle No.', x: marginX, w: 34 },
        { label: 'Document Name', x: marginX + 34, w: 40 },
        { label: 'Agency', x: marginX + 74, w: 42 },
        { label: 'Start Date', x: marginX + 116, w: 24 },
        { label: 'Expiry Date', x: marginX + 140, w: 24 },
        { label: 'Days Left / Overdue', x: marginX + 164, w: 32 },
        { label: 'Renewal (Rs.)', x: marginX + 196, w: 28, align: 'right' as const },
        { label: 'Status', x: marginX + 226, w: 24 },
        { label: 'PDF', x: marginX + 250, w: 23 },
      ];

      const drawTableHeader = (y: number) => {
        doc.setFillColor(241, 245, 249);
        doc.rect(marginX, y, pageW - marginX * 2, 7.5, 'F');
        doc.setDrawColor(203, 213, 225);
        doc.line(marginX, y + 7.5, pageW - marginX, y + 7.5);
        doc.setTextColor(51, 65, 85);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        for (const c of cols) {
          if (c.align === 'right') {
            doc.text(c.label, c.x + c.w - 1, y + 5, { align: 'right' });
          } else {
            doc.text(c.label, c.x + 1.5, y + 5);
          }
        }
        return y + 7.5;
      };

      let pageNo = 1;
      drawHeader(pageNo);
      let y = drawTableHeader(24);
      const rowH = 7;

      for (const row of filteredRows) {
        if (y + rowH > pageH - 14) {
          doc.addPage();
          pageNo += 1;
          drawHeader(pageNo);
          y = drawTableHeader(24);
        }

        if (row.status === 'expired') {
          doc.setFillColor(254, 242, 242);
          doc.rect(marginX, y, pageW - marginX * 2, rowH, 'F');
        } else if (row.status === 'expiring_soon') {
          doc.setFillColor(255, 251, 235);
          doc.rect(marginX, y, pageW - marginX * 2, rowH, 'F');
        }

        doc.setDrawColor(226, 232, 240);
        doc.line(marginX, y + rowH, pageW - marginX, y + rowH);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(15, 23, 42);
        doc.text(row.registrationNumber.slice(0, 18), cols[0].x + 1.5, y + 4.8);

        doc.setFont('helvetica', 'normal');
        doc.text(row.documentName.slice(0, 24), cols[1].x + 1.5, y + 4.8);
        doc.setTextColor(71, 85, 105);
        doc.text((row.agency || '-').slice(0, 24), cols[2].x + 1.5, y + 4.8);
        doc.text(row.startDate || '-', cols[3].x + 1.5, y + 4.8);
        doc.text(row.expiryDate || '-', cols[4].x + 1.5, y + 4.8);

        if (row.status === 'expired') {
          doc.setTextColor(185, 28, 28);
          doc.setFont('helvetica', 'bold');
        } else if (row.status === 'expiring_soon') {
          doc.setTextColor(180, 83, 9);
          doc.setFont('helvetica', 'bold');
        } else {
          doc.setTextColor(4, 120, 87);
          doc.setFont('helvetica', 'normal');
        }
        doc.text(formatDaysLabel(row.daysRemaining), cols[5].x + 1.5, y + 4.8);

        doc.setTextColor(15, 23, 42);
        doc.setFont('helvetica', 'normal');
        doc.text(
          row.renewalAmount > 0 ? row.renewalAmount.toLocaleString('en-IN') : '-',
          cols[6].x + cols[6].w - 1,
          y + 4.8,
          { align: 'right' }
        );

        if (row.status === 'expired') doc.setTextColor(185, 28, 28);
        else if (row.status === 'expiring_soon') doc.setTextColor(180, 83, 9);
        else doc.setTextColor(4, 120, 87);
        doc.setFont('helvetica', 'bold');
        doc.text(formatStatusLabel(row.status), cols[7].x + 1.5, y + 4.8);

        doc.setFont('helvetica', 'normal');
        doc.setTextColor(71, 85, 105);
        doc.text(row.attachmentDocId ? 'Attached' : '-', cols[8].x + 1.5, y + 4.8);

        y += rowH;
      }

      // Summary total footer row
      if (y + 9 > pageH - 10) {
        doc.addPage();
        pageNo += 1;
        drawHeader(pageNo);
        y = 26;
      }
      doc.setFillColor(241, 245, 249);
      doc.rect(marginX, y + 1, pageW - marginX * 2, 8, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      doc.text(`Total (${filteredRows.length} document records)`, cols[0].x + 1.5, y + 6.2);
      doc.text(
        `Rs. ${filteredSummary.totalRenewal.toLocaleString('en-IN')}`,
        cols[6].x + cols[6].w - 1,
        y + 6.2,
        { align: 'right' }
      );

      const todayStr = new Date().toISOString().slice(0, 10);
      doc.save(`vehicle-document-expiry-report-${todayStr}.pdf`);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadAttachment = async (docId: number) => {
    try {
      setDownloadingDocId(docId);
      await downloadVehicleDocFile(docId);
    } catch (err: any) {
      setError(err?.message || 'Failed to download attached file');
    } finally {
      setDownloadingDocId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header + Export Actions */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-teal-600 dark:text-teal-400" />
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              Vehicle Document Expiry Report
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Live fleet compliance across all vehicles, permits, fitness, insurance, explosive &amp; calibration certificates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={loadReport}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={handleExportPdf}
            disabled={filteredRows.length === 0 || exportingPdf}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 cursor-pointer disabled:opacity-50"
          >
            {exportingPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>Download PDF</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            disabled={filteredRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 cursor-pointer disabled:opacity-50"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Tracked Docs
          </div>
          <div className="text-xl font-display font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {filteredSummary.total}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setStatusFilter((s) => (s === 'expired' ? 'all' : 'expired'))}
          className={`rounded-xl border p-3 text-left transition-all cursor-pointer ${
            statusFilter === 'expired'
              ? 'bg-red-100 dark:bg-red-950/70 border-red-400 dark:border-red-700 ring-1 ring-red-400/50'
              : 'bg-red-50/75 dark:bg-red-950/30 border-red-200 dark:border-red-900/70 hover:bg-red-100/70'
          }`}
        >
          <div className="flex items-center gap-1 text-[11px] font-bold text-red-700 dark:text-red-400">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Expired</span>
          </div>
          <div className="text-xl font-display font-bold font-mono tabular-nums text-red-800 dark:text-red-300 mt-1">
            {filteredSummary.expired}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter((s) => (s === 'expiring_soon' ? 'all' : 'expiring_soon'))}
          className={`rounded-xl border p-3 text-left transition-all cursor-pointer ${
            statusFilter === 'expiring_soon'
              ? 'bg-amber-100 dark:bg-amber-950/70 border-amber-400 dark:border-amber-700 ring-1 ring-amber-400/50'
              : 'bg-amber-50/75 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/70 hover:bg-amber-100/70'
          }`}
        >
          <div className="flex items-center gap-1 text-[11px] font-bold text-amber-800 dark:text-amber-400">
            <Clock className="w-3.5 h-3.5" />
            <span>Expiring Soon (&le;30d)</span>
          </div>
          <div className="text-xl font-display font-bold font-mono tabular-nums text-amber-900 dark:text-amber-300 mt-1">
            {filteredSummary.expiringSoon}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter((s) => (s === 'valid' ? 'all' : 'valid'))}
          className={`rounded-xl border p-3 text-left transition-all cursor-pointer ${
            statusFilter === 'valid'
              ? 'bg-emerald-100 dark:bg-emerald-950/70 border-emerald-400 dark:border-emerald-700 ring-1 ring-emerald-400/50'
              : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/70 hover:bg-emerald-100/70'
          }`}
        >
          <div className="flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Valid (&gt;30d)</span>
          </div>
          <div className="text-xl font-display font-bold font-mono tabular-nums text-emerald-800 dark:text-emerald-300 mt-1">
            {filteredSummary.valid}
          </div>
        </button>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            Renewal Spend
          </div>
          <div className="text-xl font-display font-bold font-mono tabular-nums text-blue-800 dark:text-blue-400 mt-1">
            {formatINR(filteredSummary.totalRenewal)}
          </div>
        </div>

        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3">
          <div className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            <FileText className="w-3.5 h-3.5 text-teal-600" />
            <span>PDFs Attached</span>
          </div>
          <div className="text-xl font-display font-bold font-mono tabular-nums text-teal-700 dark:text-teal-400 mt-1">
            {filteredSummary.withPdf}
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 flex flex-wrap items-center gap-3 print:hidden">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-slate-400">
          <Filter className="w-3.5 h-3.5" />
          <span>Filters:</span>
        </div>

        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search vehicle, document, agency..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
          />
        </div>

        <select
          aria-label="Filter by Vehicle"
          value={vehicleFilter}
          onChange={(e) => setVehicleFilter(e.target.value)}
          className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
        >
          <option value="all">All Vehicles ({data?.vehicles.length ?? 0})</option>
          {(data?.vehicles || []).map((v) => (
            <option key={v.id} value={String(v.id)}>
              {v.registrationNumber} ({v.vehicleType})
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by Document Type"
          value={docTypeFilter}
          onChange={(e) => setDocTypeFilter(e.target.value)}
          className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
        >
          <option value="all">All Document Types</option>
          {(data?.documentTypes || []).map((dt) => (
            <option key={dt.id} value={String(dt.id)}>
              {dt.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by Status"
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as 'all' | 'expired' | 'expiring_soon' | 'valid')
          }
          className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
        >
          <option value="all">All Statuses</option>
          <option value="expired">Expired</option>
          <option value="expiring_soon">Expiring Soon (&le;30 Days)</option>
          <option value="valid">Valid (&gt;30 Days)</option>
        </select>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={handleResetFilters}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadReport}
            className="px-2.5 py-1 rounded bg-red-700 text-white font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Main Compliance Expiry Report Table */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {loading ? (
          <div className="p-12 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            <span>Loading live vehicle document expiry records...</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  <th className="py-3 px-3.5">Vehicle No.</th>
                  <th className="py-3 px-3">Document Name</th>
                  <th className="py-3 px-3">Agency</th>
                  <th className="py-3 px-3">Start Date</th>
                  <th className="py-3 px-3">Expiry Date</th>
                  <th className="py-3 px-3">Days Remaining / Overdue</th>
                  <th className="py-3 px-3 text-right">Renewal Amount</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3.5 text-right print:hidden">PDF / Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={9}
                      className="py-12 text-center text-slate-500 dark:text-slate-400"
                    >
                      {data?.rows.length === 0
                        ? 'No vehicle document expiry records saved yet. Open any vehicle in Vehicles Master → Docs. Expiry to enter dates and upload PDFs.'
                        : 'No records match your current filter selection.'}
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const rowBg =
                      row.status === 'expired'
                        ? 'bg-red-50/70 dark:bg-red-950/25 hover:bg-red-50 dark:hover:bg-red-950/35'
                        : row.status === 'expiring_soon'
                        ? 'bg-amber-50/70 dark:bg-amber-950/20 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40';

                    return (
                      <tr key={row.rowKey} className={rowBg}>
                        <td className="py-2.5 px-3.5 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              navigateToEdit({
                                type: 'vehicle',
                                id: row.vehicleId,
                                identifier: row.registrationNumber,
                                subTab: 'docs_expiry',
                              })
                            }
                            className="font-mono font-bold text-slate-900 dark:text-slate-100 hover:text-blue-700 dark:hover:text-blue-400 hover:underline cursor-pointer text-left"
                            title="Open vehicle Docs. Expiry tab"
                          >
                            {row.registrationNumber}
                          </button>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            {row.vehicleType}
                          </div>
                        </td>

                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {row.documentName}
                          </div>
                          {row.description && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                              {row.description}
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                          {row.agency || <span className="text-slate-400">—</span>}
                        </td>

                        <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {row.startDate || <span className="text-slate-400">—</span>}
                        </td>

                        <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {row.expiryDate || <span className="text-slate-400 font-normal">—</span>}
                        </td>

                        <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                          <span
                            className={`font-bold ${
                              row.status === 'expired'
                                ? 'text-red-700 dark:text-red-400'
                                : row.status === 'expiring_soon'
                                ? 'text-amber-700 dark:text-amber-400'
                                : row.status === 'valid'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-400 font-normal'
                            }`}
                          >
                            {formatDaysLabel(row.daysRemaining)}
                          </span>
                        </td>

                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {row.renewalAmount > 0 ? formatINR(row.renewalAmount) : '—'}
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold ${
                              row.status === 'expired'
                                ? 'bg-red-100 dark:bg-red-900/50 text-red-800 dark:text-red-300'
                                : row.status === 'expiring_soon'
                                ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300'
                                : row.status === 'valid'
                                ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                            }`}
                          >
                            {formatStatusLabel(row.status)}
                          </span>
                        </td>

                        <td className="py-2.5 px-3.5 text-right whitespace-nowrap print:hidden">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {row.attachmentDocId ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewDoc({
                                      docId: row.attachmentDocId!,
                                      title: `${row.registrationNumber} — ${row.documentName}`,
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-100 cursor-pointer"
                                  title={row.attachmentFileName || 'Preview PDF'}
                                >
                                  <Eye className="w-3 h-3" />
                                  <span>View PDF</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownloadAttachment(row.attachmentDocId!)}
                                  disabled={downloadingDocId === row.attachmentDocId}
                                  className="p-1 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                                  title={`Download ${row.attachmentFileName || 'document'}`}
                                >
                                  {downloadingDocId === row.attachmentDocId ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Download className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </>
                            ) : (
                              <span className="text-[11px] text-slate-400 mr-1">No PDF</span>
                            )}

                            {hasPermission('masters.view') && (
                              <button
                                type="button"
                                onClick={() =>
                                  navigateToEdit({
                                    type: 'vehicle',
                                    id: row.vehicleId,
                                    identifier: row.registrationNumber,
                                    subTab: 'docs_expiry',
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                title="Edit / Renew in Vehicle Master"
                              >
                                <span>Renew</span>
                                <ExternalLink className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              {filteredRows.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-bold">
                    <td colSpan={6} className="py-2.5 px-3.5 text-slate-700 dark:text-slate-300">
                      Showing {filteredRows.length} document record
                      {filteredRows.length === 1 ? '' : 's'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-blue-800 dark:text-blue-400">
                      {formatINR(filteredSummary.totalRenewal)}
                    </td>
                    <td colSpan={2} className="py-2.5 px-3.5 text-right text-[11px] font-medium text-slate-500">
                      {filteredSummary.withPdf} with uploaded PDF/Image
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>

      {previewDoc && (
        <VehicleDocPreviewModal
          docId={previewDoc.docId}
          title={previewDoc.title}
          onClose={() => setPreviewDoc(null)}
        />
      )}
    </div>
  );
}
