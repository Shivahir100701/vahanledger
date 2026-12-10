export type SqlCellValue = string | number | boolean | null;

export interface ParsedSqlRow {
  rowIndex: number;
  values: Record<string, SqlCellValue>;
  rawTuple: SqlCellValue[];
}

export interface ParsedSqlTable {
  tableName: string;
  normalizedName: string;
  columns: string[];
  rows: ParsedSqlRow[];
}

export interface ParsedSqlDump {
  tables: Map<string, ParsedSqlTable>;
  tableOrder: string[];
  emptyTables: string[];
  totalInsertStatements: number;
  totalRows: number;
  parseWarnings: string[];
}

const MAX_COLUMN_COUNT_WARNING = 500;

function stripIdentifierQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('`') && trimmed.endsWith('`')) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1).replace(/``/g, '`').replace(/""/g, '"').trim();
  }
  return trimmed;
}

function skipWhitespaceAndComments(sql: string, pos: number): number {
  const len = sql.length;
  while (pos < len) {
    const ch = sql[pos];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      pos++;
      continue;
    }
    // Single-line -- comment (MySQL requires space/control or EOL after --, handle any -- safely)
    if (ch === '-' && sql[pos + 1] === '-') {
      pos += 2;
      while (pos < len && sql[pos] !== '\n') pos++;
      continue;
    }
    // Single-line # comment
    if (ch === '#') {
      pos++;
      while (pos < len && sql[pos] !== '\n') pos++;
      continue;
    }
    // Block comment /* ... */
    if (ch === '/' && sql[pos + 1] === '*') {
      pos += 2;
      while (pos < len && !(sql[pos] === '*' && sql[pos + 1] === '/')) {
        pos++;
      }
      if (pos < len) pos += 2;
      continue;
    }
    break;
  }
  return pos;
}

function readIdentifierToken(sql: string, start: number): { value: string; nextPos: number } {
  let pos = skipWhitespaceAndComments(sql, start);
  const len = sql.length;
  if (pos >= len) return { value: '', nextPos: pos };

  const quote = sql[pos];
  if (quote === '`' || quote === '"') {
    pos++;
    let out = '';
    while (pos < len) {
      const ch = sql[pos];
      if (ch === quote) {
        if (sql[pos + 1] === quote) {
          out += quote;
          pos += 2;
          continue;
        }
        pos++;
        break;
      }
      out += ch;
      pos++;
    }
    return { value: out.trim(), nextPos: pos };
  }

  let end = pos;
  while (end < len && /[A-Za-z0-9_$]/.test(sql[end])) {
    end++;
  }
  return { value: sql.slice(pos, end), nextPos: end };
}

function readTableName(sql: string, start: number): { tableName: string; nextPos: number } {
  const first = readIdentifierToken(sql, start);
  let pos = skipWhitespaceAndComments(sql, first.nextPos);
  if (sql[pos] === '.') {
    const second = readIdentifierToken(sql, pos + 1);
    return { tableName: second.value || first.value, nextPos: second.nextPos };
  }
  return { tableName: first.value, nextPos: first.nextPos };
}

function readBalancedParenContent(sql: string, openParenPos: number): { content: string; nextPos: number } {
  const len = sql.length;
  let pos = openParenPos + 1;
  let depth = 1;
  let inQuote: "'" | '"' | '`' | null = null;

  while (pos < len && depth > 0) {
    const ch = sql[pos];
    if (inQuote) {
      if (ch === '\\' && inQuote !== '`') {
        pos += 2;
        continue;
      }
      if (ch === inQuote) {
        if (sql[pos + 1] === inQuote) {
          pos += 2;
          continue;
        }
        inQuote = null;
      }
      pos++;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      inQuote = ch;
      pos++;
      continue;
    }
    if (ch === '-' && sql[pos + 1] === '-') {
      while (pos < len && sql[pos] !== '\n') pos++;
      continue;
    }
    if (ch === '#') {
      while (pos < len && sql[pos] !== '\n') pos++;
      continue;
    }
    if (ch === '/' && sql[pos + 1] === '*') {
      pos += 2;
      while (pos < len && !(sql[pos] === '*' && sql[pos + 1] === '/')) pos++;
      if (pos < len) pos += 2;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    pos++;
  }

  return {
    content: sql.slice(openParenPos + 1, Math.max(openParenPos + 1, pos - 1)),
    nextPos: pos,
  };
}

function splitTopLevelCommas(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  let inQuote: "'" | '"' | '`' | null = null;
  const len = text.length;

  for (let i = 0; i < len; i++) {
    const ch = text[i];
    if (inQuote) {
      if (ch === '\\' && inQuote !== '`') {
        i++;
        continue;
      }
      if (ch === inQuote) {
        if (text[i + 1] === inQuote) {
          i++;
          continue;
        }
        inQuote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inQuote = ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function parseCreateTableColumns(body: string): string[] {
  const cols: string[] = [];
  const items = splitTopLevelCommas(body);
  for (const rawItem of items) {
    const item = rawItem.trim();
    if (!item) continue;
    const upper = item.toUpperCase();
    if (
      upper.startsWith('PRIMARY ') ||
      upper.startsWith('KEY ') ||
      upper.startsWith('KEY`') ||
      upper.startsWith('UNIQUE ') ||
      upper.startsWith('INDEX ') ||
      upper.startsWith('FULLTEXT ') ||
      upper.startsWith('SPATIAL ') ||
      upper.startsWith('CONSTRAINT ') ||
      upper.startsWith('CHECK ') ||
      upper.startsWith('FOREIGN ')
    ) {
      continue;
    }
    const { value } = readIdentifierToken(item, 0);
    if (value) cols.push(value);
  }
  return cols;
}

function parseQuotedString(sql: string, start: number): { value: string; nextPos: number } {
  const quoteChar = sql[start];
  const len = sql.length;
  let pos = start + 1;
  let out = '';

  while (pos < len) {
    const ch = sql[pos];
    if (ch === '\\') {
      const next = sql[pos + 1];
      if (next === undefined) {
        pos++;
        break;
      }
      switch (next) {
        case '0':
          out += '';
          break;
        case 'b':
          out += '\b';
          break;
        case 'n':
          out += '\n';
          break;
        case 'r':
          out += '\r';
          break;
        case 't':
          out += '\t';
          break;
        case 'Z':
          out += '\x1a';
          break;
        case '\\':
          out += '\\';
          break;
        case "'":
          out += "'";
          break;
        case '"':
          out += '"';
          break;
        default:
          out += next;
          break;
      }
      pos += 2;
      continue;
    }

    if (ch === quoteChar) {
      if (sql[pos + 1] === quoteChar) {
        out += quoteChar;
        pos += 2;
        continue;
      }
      pos++;
      break;
    }

    out += ch;
    pos++;
  }

  return { value: out, nextPos: pos };
}

function parseValueToken(sql: string, start: number): { value: SqlCellValue; nextPos: number } {
  let pos = skipWhitespaceAndComments(sql, start);
  const len = sql.length;
  if (pos >= len) return { value: null, nextPos: pos };

  // Handle charset/national prefix like _utf8mb4'...', N'...', X'...', b'...'
  if (
    (sql[pos] === 'N' || sql[pos] === 'n') &&
    sql[pos + 1] === "'"
  ) {
    pos++;
  } else if (
    (sql[pos] === 'b' || sql[pos] === 'B' || sql[pos] === 'x' || sql[pos] === 'X') &&
    sql[pos + 1] === "'"
  ) {
    const litType = sql[pos].toLowerCase();
    const strRes = parseQuotedString(sql, pos + 1);
    if (litType === 'b') {
      return { value: strRes.value === '1', nextPos: strRes.nextPos };
    }
    return { value: strRes.value, nextPos: strRes.nextPos };
  } else if (sql[pos] === '_') {
    const ahead = sql.slice(pos, pos + 32);
    const charsetMatch = /^_[A-Za-z0-9_]+\s*'/.exec(ahead);
    if (charsetMatch) {
      pos += charsetMatch[0].length - 1;
    }
  }

  const ch = sql[pos];
  if (ch === "'" || ch === '"') {
    return parseQuotedString(sql, pos);
  }

  // Unquoted token (NULL, number, boolean, function like NOW())
  let end = pos;
  let parenDepth = 0;
  while (end < len) {
    const c = sql[end];
    if (c === '(') {
      parenDepth++;
      end++;
      continue;
    }
    if (c === ')' && parenDepth > 0) {
      parenDepth--;
      end++;
      continue;
    }
    if (parenDepth === 0 && (c === ',' || c === ')' || c === ';')) {
      break;
    }
    end++;
  }

  const raw = sql.slice(pos, end).trim();
  const upper = raw.toUpperCase();
  if (upper === 'NULL' || raw === '') return { value: null, nextPos: end };
  if (upper === 'TRUE') return { value: true, nextPos: end };
  if (upper === 'FALSE') return { value: false, nextPos: end };
  if (/^-?\d+(\.\d+)?$/.test(raw)) {
    const n = Number(raw);
    if (Number.isSafeInteger(n) || raw.length <= 15) {
      return { value: Number.isFinite(n) ? n : raw, nextPos: end };
    }
    return { value: raw, nextPos: end };
  }
  return { value: raw, nextPos: end };
}

function skipStatementToSemicolon(sql: string, start: number): number {
  const len = sql.length;
  let pos = start;
  let inQuote: "'" | '"' | '`' | null = null;
  while (pos < len) {
    const ch = sql[pos];
    if (inQuote) {
      if (ch === '\\' && inQuote !== '`') {
        pos += 2;
        continue;
      }
      if (ch === inQuote) {
        if (sql[pos + 1] === inQuote) {
          pos += 2;
          continue;
        }
        inQuote = null;
      }
      pos++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inQuote = ch;
      pos++;
      continue;
    }
    if (ch === '-' && sql[pos + 1] === '-') {
      while (pos < len && sql[pos] !== '\n') pos++;
      continue;
    }
    if (ch === '#') {
      while (pos < len && sql[pos] !== '\n') pos++;
      continue;
    }
    if (ch === '/' && sql[pos + 1] === '*') {
      pos += 2;
      while (pos < len && !(sql[pos] === '*' && sql[pos + 1] === '/')) pos++;
      if (pos < len) pos += 2;
      continue;
    }
    if (ch === ';') {
      return pos + 1;
    }
    pos++;
  }
  return len;
}

function matchKeywordAt(sql: string, pos: number, keyword: string): boolean {
  const slice = sql.slice(pos, pos + keyword.length);
  if (slice.toUpperCase() !== keyword.toUpperCase()) return false;
  const after = sql[pos + keyword.length];
  return !after || !/[A-Za-z0-9_$]/.test(after);
}

export function parseMysqlDump(sqlInput: string): ParsedSqlDump {
  // Normalize UTF-8 BOM if present
  const sql = sqlInput.charCodeAt(0) === 0xfeff ? sqlInput.slice(1) : sqlInput;
  const len = sql.length;

  const tables = new Map<string, ParsedSqlTable>();
  const tableOrder: string[] = [];
  const createTableOrder: string[] = [];
  const schemaColumnsByTable = new Map<string, string[]>();
  const parseWarnings: string[] = [];
  let totalInsertStatements = 0;
  let totalRows = 0;

  const ensureTable = (tableName: string, cols?: string[]): ParsedSqlTable => {
    const normalizedName = tableName.trim().toLowerCase();
    let tbl = tables.get(normalizedName);
    if (!tbl) {
      tbl = {
        tableName: tableName.trim(),
        normalizedName,
        columns: cols && cols.length > 0 ? [...cols] : schemaColumnsByTable.get(normalizedName) || [],
        rows: [],
      };
      tables.set(normalizedName, tbl);
      tableOrder.push(normalizedName);
    } else if (tbl.columns.length === 0 && cols && cols.length > 0) {
      tbl.columns = [...cols];
    }
    return tbl;
  };

  let pos = 0;
  while (pos < len) {
    pos = skipWhitespaceAndComments(sql, pos);
    if (pos >= len) break;

    if (sql[pos] === ';') {
      pos++;
      continue;
    }

    // CREATE [TEMPORARY] TABLE [IF NOT EXISTS] tbl (...)
    if (matchKeywordAt(sql, pos, 'CREATE')) {
      let cur = skipWhitespaceAndComments(sql, pos + 6);
      if (matchKeywordAt(sql, cur, 'TEMPORARY')) {
        cur = skipWhitespaceAndComments(sql, cur + 9);
      }
      if (matchKeywordAt(sql, cur, 'TABLE')) {
        cur = skipWhitespaceAndComments(sql, cur + 5);
        if (matchKeywordAt(sql, cur, 'IF')) {
          cur = skipWhitespaceAndComments(sql, cur + 2);
          if (matchKeywordAt(sql, cur, 'NOT')) {
            cur = skipWhitespaceAndComments(sql, cur + 3);
            if (matchKeywordAt(sql, cur, 'EXISTS')) {
              cur = skipWhitespaceAndComments(sql, cur + 6);
            }
          }
        }
        const tblNameRes = readTableName(sql, cur);
        cur = skipWhitespaceAndComments(sql, tblNameRes.nextPos);
        if (tblNameRes.tableName && sql[cur] === '(') {
          const paren = readBalancedParenContent(sql, cur);
          const cols = parseCreateTableColumns(paren.content);
          const norm = tblNameRes.tableName.trim().toLowerCase();
          if (cols.length > 0) {
            schemaColumnsByTable.set(norm, cols);
          }
          if (!createTableOrder.includes(norm)) {
            createTableOrder.push(norm);
          }
          ensureTable(tblNameRes.tableName, cols);
          pos = skipStatementToSemicolon(sql, paren.nextPos);
          continue;
        }
      }
      pos = skipStatementToSemicolon(sql, pos);
      continue;
    }

    // INSERT / REPLACE statements
    const isInsert = matchKeywordAt(sql, pos, 'INSERT');
    const isReplace = !isInsert && matchKeywordAt(sql, pos, 'REPLACE');
    if (isInsert || isReplace) {
      let cur = skipWhitespaceAndComments(sql, pos + (isInsert ? 6 : 7));
      for (const mod of ['LOW_PRIORITY', 'DELAYED', 'HIGH_PRIORITY', 'IGNORE']) {
        if (matchKeywordAt(sql, cur, mod)) {
          cur = skipWhitespaceAndComments(sql, cur + mod.length);
        }
      }
      if (matchKeywordAt(sql, cur, 'INTO')) {
        cur = skipWhitespaceAndComments(sql, cur + 4);
      }

      const tblRes = readTableName(sql, cur);
      const rawTableName = tblRes.tableName;
      cur = skipWhitespaceAndComments(sql, tblRes.nextPos);

      if (!rawTableName) {
        pos = skipStatementToSemicolon(sql, pos);
        continue;
      }

      let explicitCols: string[] | undefined;
      if (sql[cur] === '(') {
        const colsParen = readBalancedParenContent(sql, cur);
        explicitCols = splitTopLevelCommas(colsParen.content)
          .map((c) => stripIdentifierQuotes(c))
          .filter(Boolean);
        cur = skipWhitespaceAndComments(sql, colsParen.nextPos);
      }

      if (!matchKeywordAt(sql, cur, 'VALUES') && !matchKeywordAt(sql, cur, 'VALUE')) {
        parseWarnings.push(
          `Skipped non-VALUES ${isInsert ? 'INSERT' : 'REPLACE'} statement for table "${rawTableName}".`
        );
        pos = skipStatementToSemicolon(sql, cur);
        continue;
      }
      cur = skipWhitespaceAndComments(sql, cur + (matchKeywordAt(sql, cur, 'VALUES') ? 6 : 5));

      totalInsertStatements++;
      const normTable = rawTableName.trim().toLowerCase();
      const colList = explicitCols && explicitCols.length > 0
        ? explicitCols
        : schemaColumnsByTable.get(normTable) || [];
      const tableObj = ensureTable(rawTableName, colList);

      while (cur < len) {
        cur = skipWhitespaceAndComments(sql, cur);
        if (sql[cur] !== '(') break;
        cur++; // consume '('

        const tuple: SqlCellValue[] = [];
        while (cur < len) {
          cur = skipWhitespaceAndComments(sql, cur);
          if (sql[cur] === ')') {
            cur++;
            break;
          }
          const valRes = parseValueToken(sql, cur);
          tuple.push(valRes.value);
          cur = skipWhitespaceAndComments(sql, valRes.nextPos);
          if (sql[cur] === ',') {
            cur++;
            continue;
          }
          if (sql[cur] === ')') {
            cur++;
            break;
          }
          // Defensive advance to avoid infinite loop on malformed tokens
          if (valRes.nextPos === cur) cur++;
        }

        const effectiveCols =
          colList.length > 0
            ? colList
            : tableObj.columns.length > 0
            ? tableObj.columns
            : tuple.map((_, i) => `col_${i + 1}`);

        if (effectiveCols.length > MAX_COLUMN_COUNT_WARNING) {
          parseWarnings.push(`Table "${rawTableName}" has ${effectiveCols.length} columns.`);
        }

        const recordValues: Record<string, SqlCellValue> = {};
        for (let i = 0; i < tuple.length; i++) {
          const key = effectiveCols[i] || `col_${i + 1}`;
          recordValues[key] = tuple[i];
        }

        tableObj.rows.push({
          rowIndex: tableObj.rows.length + 1,
          values: recordValues,
          rawTuple: tuple,
        });
        totalRows++;

        cur = skipWhitespaceAndComments(sql, cur);
        if (sql[cur] === ',') {
          cur++;
          continue;
        }
        break;
      }

      pos = skipStatementToSemicolon(sql, cur);
      continue;
    }

    pos = skipStatementToSemicolon(sql, pos);
  }

  const emptyTables: string[] = [];
  for (const tName of createTableOrder) {
    const tbl = tables.get(tName);
    if (!tbl || tbl.rows.length === 0) {
      emptyTables.push(tbl?.tableName || tName);
    }
  }

  return {
    tables,
    tableOrder,
    emptyTables,
    totalInsertStatements,
    totalRows,
    parseWarnings,
  };
}

// ==================== LEGACY FIELD NORMALIZATION HELPERS ====================
export function normalizeFieldKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function pickCol(
  row: Record<string, SqlCellValue>,
  aliases: string[]
): SqlCellValue {
  for (const a of aliases) {
    if (Object.prototype.hasOwnProperty.call(row, a)) {
      return row[a];
    }
  }
  const normalizedEntries = new Map<string, SqlCellValue>();
  for (const [k, v] of Object.entries(row)) {
    normalizedEntries.set(normalizeFieldKey(k), v);
  }
  for (const a of aliases) {
    const norm = normalizeFieldKey(a);
    if (normalizedEntries.has(norm)) {
      return normalizedEntries.get(norm) ?? null;
    }
  }
  return null;
}

export function cleanText(val: SqlCellValue): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).replace(/\r\n/g, '\n').trim();
  if (!s || s.toUpperCase() === 'NULL') return null;
  return s;
}

export function cleanUpperCode(val: SqlCellValue): string | null {
  const t = cleanText(val);
  return t ? t.replace(/\s+/g, '').toUpperCase() : null;
}

export function cleanSpacedUpper(val: SqlCellValue): string | null {
  const t = cleanText(val);
  return t ? t.replace(/\s+/g, ' ').toUpperCase() : null;
}

export function toNumber(val: SqlCellValue, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'number') return Number.isFinite(val) ? val : fallback;
  if (typeof val === 'boolean') return val ? 1 : 0;
  const cleaned = String(val).replace(/,/g, '').trim();
  if (!cleaned) return fallback;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function toIsoDate(val: SqlCellValue): string | null {
  const raw = cleanText(val);
  if (!raw) return null;
  if (
    raw.startsWith('0000-00-00') ||
    raw === '00/00/0000' ||
    raw === '00-00-0000' ||
    raw === '1900-01-01'
  ) {
    return null;
  }

  // YYYY-MM-DD or YYYY-MM-DD HH:MM:SS or YYYY/MM/DD
  const ymd = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(raw);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    if (year >= 1920 && year <= 2099 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return null;
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmy = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})(?:\s.*)?$/.exec(raw);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (year >= 1920 && year <= 2099 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return null;
  }

  // Fallback JS Date parse for textual dates like "12-Apr-2024"
  const dt = new Date(raw);
  if (!Number.isNaN(dt.getTime())) {
    const y = dt.getUTCFullYear();
    if (y >= 1920 && y <= 2099) {
      return dt.toISOString().slice(0, 10);
    }
  }
  return null;
}

export function cleanMobile(val: SqlCellValue, fallback = '0000000000'): string {
  const raw = cleanText(val);
  if (!raw) return fallback;
  const digits = raw.replace(/[^\d+]/g, '');
  if (digits.length >= 7) return digits.slice(0, 20);
  return raw.slice(0, 20) || fallback;
}
