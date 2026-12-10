import {
  CustomChildTableColumn,
  CustomModuleChildRowItem,
  CustomModuleChildTableDef,
  CustomModuleFieldDef,
  FieldVisibilityConfig,
  VisibilityRule,
} from './dev-tools-types';
import {
  BuiltinConditionalRule,
  ConditionalAction,
  ConditionalCriterion,
  FormFieldConfig,
  isVisualHelperFieldType,
} from './form-config-types';

type TokenType =
  | 'number'
  | 'string'
  | 'boolean'
  | 'ident'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'comma'
  | 'dot'
  | 'eof';

interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

type AstNode =
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'ident'; name: string }
  | { kind: 'member'; object: string; property: string }
  | { kind: 'unary'; op: '-' | '+' | '!' | 'NOT'; arg: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode }
  | { kind: 'call'; fn: string; args: AstNode[] };

const ALLOWED_SCALAR_FUNCTIONS = new Set([
  'ROUND',
  'ABS',
  'MIN',
  'MAX',
  'IF',
  'COALESCE',
  'FLOOR',
  'CEIL',
  'SUM',
  'AVG',
  'PERCENT',
  'PCT_OF',
  'CONCAT',
  'COMBINE',
  'DATE_ADD',
  'DATE_DIFF',
  'TODAY',
  'UPPER',
  'LOWER',
  'TRIM',
]);

const ROLLUP_FUNCTIONS = new Set(['SUM', 'AVG', 'COUNT', 'MIN', 'MAX']);

const MULTI_CHAR_OPS = ['<=', '>=', '!=', '<>', '==', '&&', '||'];
const SINGLE_CHAR_OPS = new Set(['+', '-', '*', '/', '%', '=', '<', '>', '!']);

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = expression.length;

  while (i < len) {
    const ch = expression[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen', value: '(', pos: i });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ')', pos: i });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ',', pos: i });
      i++;
      continue;
    }
    if (ch === '.') {
      tokens.push({ type: 'dot', value: '.', pos: i });
      i++;
      continue;
    }

    // String literals: "..." or '...'
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i++;
      let str = '';
      let closed = false;
      while (i < len) {
        if (expression[i] === '\\' && i + 1 < len) {
          str += expression[i + 1];
          i += 2;
          continue;
        }
        if (expression[i] === quote) {
          closed = true;
          i++;
          break;
        }
        str += expression[i];
        i++;
      }
      if (!closed) {
        throw new Error(`Unterminated string literal at position ${start + 1}`);
      }
      tokens.push({ type: 'string', value: str, pos: start });
      continue;
    }

    // Numeric literals
    if (/[0-9]/.test(ch)) {
      const start = i;
      let hasDot = false;
      while (i < len) {
        const c = expression[i];
        if (/[0-9]/.test(c)) {
          i++;
        } else if (c === '.' && !hasDot && i + 1 < len && /[0-9]/.test(expression[i + 1])) {
          hasDot = true;
          i++;
        } else {
          break;
        }
      }
      const raw = expression.slice(start, i);
      tokens.push({ type: 'number', value: raw, pos: start });
      continue;
    }

    // Multi-char operators
    const twoChar = expression.slice(i, i + 2);
    if (MULTI_CHAR_OPS.includes(twoChar)) {
      tokens.push({ type: 'op', value: twoChar, pos: i });
      i += 2;
      continue;
    }

    // Single-char operators
    if (SINGLE_CHAR_OPS.has(ch)) {
      tokens.push({ type: 'op', value: ch, pos: i });
      i++;
      continue;
    }

    // Identifiers and keywords
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      while (i < len && /[a-zA-Z0-9_]/.test(expression[i])) {
        i++;
      }
      const word = expression.slice(start, i);
      const upper = word.toUpperCase();
      if (upper === 'TRUE' || upper === 'FALSE') {
        tokens.push({ type: 'boolean', value: upper, pos: start });
      } else if (upper === 'AND') {
        tokens.push({ type: 'op', value: '&&', pos: start });
      } else if (upper === 'OR') {
        tokens.push({ type: 'op', value: '||', pos: start });
      } else if (upper === 'NOT') {
        tokens.push({ type: 'op', value: 'NOT', pos: start });
      } else {
        tokens.push({ type: 'ident', value: word, pos: start });
      }
      continue;
    }

    throw new Error(`Unexpected character "${ch}" at position ${i + 1}`);
  }

  tokens.push({ type: 'eof', value: '', pos: len });
  return tokens;
}

class Parser {
  private idx = 0;

  constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.idx] || { type: 'eof', value: '', pos: 0 };
  }

  private consume(): Token {
    const t = this.peek();
    this.idx++;
    return t;
  }

  parse(): AstNode {
    const node = this.parseOr();
    if (this.peek().type !== 'eof') {
      const t = this.peek();
      throw new Error(`Unexpected token "${t.value || t.type}" at position ${t.pos + 1}`);
    }
    return node;
  }

  private parseOr(): AstNode {
    let left = this.parseAnd();
    while (this.peek().type === 'op' && this.peek().value === '||') {
      const op = this.consume().value;
      const right = this.parseAnd();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseAnd(): AstNode {
    let left = this.parseEquality();
    while (this.peek().type === 'op' && this.peek().value === '&&') {
      const op = this.consume().value;
      const right = this.parseEquality();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseEquality(): AstNode {
    let left = this.parseComparison();
    while (
      this.peek().type === 'op' &&
      (this.peek().value === '==' ||
        this.peek().value === '=' ||
        this.peek().value === '!=' ||
        this.peek().value === '<>')
    ) {
      const op = this.consume().value;
      const right = this.parseComparison();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseComparison(): AstNode {
    let left = this.parseAdditive();
    while (
      this.peek().type === 'op' &&
      (this.peek().value === '<' ||
        this.peek().value === '<=' ||
        this.peek().value === '>' ||
        this.peek().value === '>=')
    ) {
      const op = this.consume().value;
      const right = this.parseAdditive();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseAdditive(): AstNode {
    let left = this.parseMultiplicative();
    while (this.peek().type === 'op' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMultiplicative();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): AstNode {
    let left = this.parseUnary();
    while (
      this.peek().type === 'op' &&
      (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')
    ) {
      const op = this.consume().value;
      const right = this.parseUnary();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): AstNode {
    const t = this.peek();
    if (
      t.type === 'op' &&
      (t.value === '-' || t.value === '+' || t.value === '!' || t.value === 'NOT')
    ) {
      this.consume();
      const arg = this.parseUnary();
      return { kind: 'unary', op: t.value as '-' | '+' | '!' | 'NOT', arg };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): AstNode {
    const t = this.peek();
    if (t.type === 'number') {
      this.consume();
      const num = Number(t.value);
      if (!Number.isFinite(num)) {
        throw new Error(`Invalid number "${t.value}" at position ${t.pos + 1}`);
      }
      return { kind: 'number', value: num };
    }
    if (t.type === 'string') {
      this.consume();
      return { kind: 'string', value: t.value };
    }
    if (t.type === 'boolean') {
      this.consume();
      return { kind: 'boolean', value: t.value === 'TRUE' };
    }
    if (t.type === 'lparen') {
      this.consume();
      const expr = this.parseOr();
      if (this.peek().type !== 'rparen') {
        throw new Error(`Expected ")" at position ${this.peek().pos + 1}`);
      }
      this.consume();
      return expr;
    }
    if (t.type === 'ident') {
      this.consume();
      if (this.peek().type === 'lparen') {
        this.consume();
        const args: AstNode[] = [];
        if (this.peek().type !== 'rparen') {
          args.push(this.parseOr());
          while (this.peek().type === 'comma') {
            this.consume();
            args.push(this.parseOr());
          }
        }
        if (this.peek().type !== 'rparen') {
          throw new Error(`Expected ")" after arguments to ${t.value}`);
        }
        this.consume();
        return { kind: 'call', fn: t.value.toUpperCase(), args };
      }
      if (this.peek().type === 'dot') {
        this.consume();
        const prop = this.peek();
        if (prop.type !== 'ident') {
          throw new Error(`Expected column name after "${t.value}." at position ${prop.pos + 1}`);
        }
        this.consume();
        return { kind: 'member', object: t.value, property: prop.value };
      }
      return { kind: 'ident', name: t.value };
    }

    throw new Error(`Unexpected token "${t.value || t.type}" at position ${t.pos + 1}`);
  }
}

export interface FormulaContext {
  values: Record<string, unknown>;
  childRowsByTable?: Record<string, Array<Record<string, unknown>>>;
}

export interface FormulaValidationResult {
  valid: boolean;
  error?: string;
  referencedFields: string[];
  referencedRollups: Array<{ tableKey: string; columnKey?: string; fn: string }>;
}

function collectAstReferences(
  node: AstNode,
  scope: 'parent' | 'child',
  allowedFields: Set<string> | null,
  childTablesMap: Map<string, Set<string>> | null,
  referencedFields: Set<string>,
  referencedRollups: Array<{ tableKey: string; columnKey?: string; fn: string }>
): void {
  switch (node.kind) {
    case 'number':
    case 'string':
    case 'boolean':
      return;
    case 'ident': {
      if (allowedFields && !allowedFields.has(node.name)) {
        throw new Error(`Unknown field reference "${node.name}"`);
      }
      referencedFields.add(node.name);
      return;
    }
    case 'member': {
      throw new Error(
        `Direct table reference "${node.object}.${node.property}" must be wrapped in SUM(), AVG(), COUNT(), MIN(), or MAX()`
      );
    }
    case 'unary': {
      collectAstReferences(
        node.arg,
        scope,
        allowedFields,
        childTablesMap,
        referencedFields,
        referencedRollups
      );
      return;
    }
    case 'binary': {
      collectAstReferences(
        node.left,
        scope,
        allowedFields,
        childTablesMap,
        referencedFields,
        referencedRollups
      );
      collectAstReferences(
        node.right,
        scope,
        allowedFields,
        childTablesMap,
        referencedFields,
        referencedRollups
      );
      return;
    }
    case 'call': {
      const fn = node.fn;
      if (ROLLUP_FUNCTIONS.has(fn) && node.args.length === 1) {
        const arg = node.args[0];
        if (arg.kind === 'member') {
          if (scope === 'child') {
            throw new Error(`Child row formula cannot use table rollup ${fn}(${arg.object}.${arg.property})`);
          }
          if (childTablesMap) {
            const cols = childTablesMap.get(arg.object);
            if (!cols) {
              throw new Error(`Unknown child table "${arg.object}" in ${fn}(${arg.object}.${arg.property})`);
            }
            if (!cols.has(arg.property)) {
              throw new Error(
                `Unknown column "${arg.property}" on child table "${arg.object}"`
              );
            }
          }
          referencedRollups.push({ tableKey: arg.object, columnKey: arg.property, fn });
          return;
        }
        if (fn === 'COUNT' && arg.kind === 'ident' && childTablesMap?.has(arg.name)) {
          if (scope === 'child') {
            throw new Error(`Child row formula cannot use table rollup COUNT(${arg.name})`);
          }
          referencedRollups.push({ tableKey: arg.name, fn: 'COUNT' });
          return;
        }
      }

      if (!ALLOWED_SCALAR_FUNCTIONS.has(fn)) {
        if (ROLLUP_FUNCTIONS.has(fn)) {
          throw new Error(
            `${fn}() expects either a child table column like ${fn}(tableKey.colKey)${
              fn === 'COUNT' ? ' or COUNT(tableKey)' : fn === 'MIN' || fn === 'MAX' ? ' or numeric arguments' : ''
            }`
          );
        }
        throw new Error(`Unsupported function "${fn}()"`);
      }

      if (fn === 'IF' && node.args.length !== 3) {
        throw new Error('IF(condition, trueValue, falseValue) requires 3 parts: condition, value if true, value if false');
      }
      if ((fn === 'ABS' || fn === 'FLOOR' || fn === 'CEIL' || fn === 'UPPER' || fn === 'LOWER' || fn === 'TRIM') && node.args.length !== 1) {
        throw new Error(`${fn}() needs exactly 1 value inside parentheses`);
      }
      if (fn === 'ROUND' && (node.args.length < 1 || node.args.length > 2)) {
        throw new Error('ROUND(value, decimals) accepts 1 or 2 parts');
      }
      if ((fn === 'PERCENT' || fn === 'PCT_OF' || fn === 'DATE_ADD' || fn === 'DATE_DIFF') && node.args.length !== 2) {
        throw new Error(`${fn}() needs exactly 2 parts separated by a comma`);
      }
      if (fn === 'TODAY' && node.args.length !== 0) {
        throw new Error('TODAY() takes no arguments inside parentheses');
      }
      if (fn === 'COMBINE' && node.args.length < 2) {
        throw new Error('COMBINE(separator, text1, text2, ...) needs a separator and at least 1 field');
      }
      if ((fn === 'MIN' || fn === 'MAX' || fn === 'COALESCE' || fn === 'SUM' || fn === 'AVG' || fn === 'CONCAT') && node.args.length < 1) {
        throw new Error(`${fn}() requires at least 1 argument`);
      }

      for (const arg of node.args) {
        collectAstReferences(
          arg,
          scope,
          allowedFields,
          childTablesMap,
          referencedFields,
          referencedRollups
        );
      }
    }
  }
}

export function validateFormulaSyntax(
  expression: string,
  options?: {
    scope?: 'parent' | 'child';
    allowedFieldKeys?: string[];
    childTables?: Array<{ tableKey: string; columns: Array<{ colKey: string }> }>;
  }
): FormulaValidationResult {
  const trimmed = (expression || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      error: 'Formula expression cannot be empty',
      referencedFields: [],
      referencedRollups: [],
    };
  }
  if (trimmed.length > 500) {
    return {
      valid: false,
      error: 'Formula expression exceeds 500 characters',
      referencedFields: [],
      referencedRollups: [],
    };
  }

  try {
    const tokens = tokenize(trimmed);
    const ast = new Parser(tokens).parse();
    const scope = options?.scope || 'parent';
    const allowedSet = options?.allowedFieldKeys ? new Set(options.allowedFieldKeys) : null;
    const childMap = options?.childTables
      ? new Map(
          options.childTables.map((t) => [
            t.tableKey,
            new Set((t.columns || []).map((c) => c.colKey)),
          ])
        )
      : null;

    const referencedFields = new Set<string>();
    const referencedRollups: Array<{ tableKey: string; columnKey?: string; fn: string }> = [];
    collectAstReferences(
      ast,
      scope,
      allowedSet,
      childMap,
      referencedFields,
      referencedRollups
    );

    return {
      valid: true,
      referencedFields: Array.from(referencedFields),
      referencedRollups,
    };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Invalid formula syntax',
      referencedFields: [],
      referencedRollups: [],
    };
  }
}

export function detectFormulaCycle(
  dependencies: Map<string, string[]>
): { hasCycle: boolean; cyclePath?: string[] } {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];

  const dfs = (node: string): string[] | null => {
    if (visiting.has(node)) {
      const idx = stack.indexOf(node);
      return [...stack.slice(Math.max(0, idx)), node];
    }
    if (visited.has(node)) return null;

    visiting.add(node);
    stack.push(node);
    const deps = dependencies.get(node) || [];
    for (const dep of deps) {
      if (!dependencies.has(dep)) continue;
      const cycle = dfs(dep);
      if (cycle) return cycle;
    }
    stack.pop();
    visiting.delete(node);
    visited.add(node);
    return null;
  };

  for (const key of dependencies.keys()) {
    const cycle = dfs(key);
    if (cycle) {
      return { hasCycle: true, cyclePath: cycle };
    }
  }
  return { hasCycle: false };
}

function toNum(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (val === null || val === undefined) return 0;
  const s = String(val).trim();
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function toBool(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0 && Number.isFinite(val);
  if (val === null || val === undefined) return false;
  const s = String(val).trim().toLowerCase();
  if (!s || s === 'false' || s === '0' || s === 'no') return false;
  return true;
}

function isEmptyVal(val: unknown): boolean {
  return val === null || val === undefined || String(val).trim() === '';
}

function evalAst(node: AstNode, ctx: FormulaContext): unknown {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'string':
      return node.value;
    case 'boolean':
      return node.value;
    case 'ident': {
      const raw = ctx.values[node.name];
      if (raw === undefined || raw === null || raw === '') return 0;
      if (typeof raw === 'number' || typeof raw === 'boolean') return raw;
      const str = String(raw).trim();
      const num = Number(str);
      return str !== '' && Number.isFinite(num) ? num : str;
    }
    case 'member':
      return 0;
    case 'unary': {
      const arg = evalAst(node.arg, ctx);
      if (node.op === '-') return -toNum(arg);
      if (node.op === '+') return toNum(arg);
      return !toBool(arg);
    }
    case 'binary': {
      if (node.op === '&&') {
        return toBool(evalAst(node.left, ctx)) && toBool(evalAst(node.right, ctx));
      }
      if (node.op === '||') {
        return toBool(evalAst(node.left, ctx)) || toBool(evalAst(node.right, ctx));
      }
      const left = evalAst(node.left, ctx);
      const right = evalAst(node.right, ctx);
      switch (node.op) {
        case '+':
          if (typeof left === 'string' && Number.isNaN(Number(left))) {
            return `${left}${right ?? ''}`;
          }
          if (typeof right === 'string' && Number.isNaN(Number(right))) {
            return `${left ?? ''}${right}`;
          }
          return toNum(left) + toNum(right);
        case '-':
          return toNum(left) - toNum(right);
        case '*':
          return toNum(left) * toNum(right);
        case '/': {
          const denom = toNum(right);
          return denom === 0 ? 0 : toNum(left) / denom;
        }
        case '%': {
          const denom = toNum(right);
          return denom === 0 ? 0 : toNum(left) % denom;
        }
        case '==':
        case '=':
          return typeof left === 'string' || typeof right === 'string'
            ? String(left ?? '').trim().toLowerCase() === String(right ?? '').trim().toLowerCase()
            : toNum(left) === toNum(right);
        case '!=':
        case '<>':
          return typeof left === 'string' || typeof right === 'string'
            ? String(left ?? '').trim().toLowerCase() !== String(right ?? '').trim().toLowerCase()
            : toNum(left) !== toNum(right);
        case '<':
          return toNum(left) < toNum(right);
        case '<=':
          return toNum(left) <= toNum(right);
        case '>':
          return toNum(left) > toNum(right);
        case '>=':
          return toNum(left) >= toNum(right);
        default:
          return 0;
      }
    }
    case 'call': {
      const fn = node.fn;
      if (ROLLUP_FUNCTIONS.has(fn) && node.args.length === 1) {
        const arg = node.args[0];
        if (arg.kind === 'member') {
          const rows = ctx.childRowsByTable?.[arg.object] || [];
          if (fn === 'COUNT') {
            return rows.filter((r) => !isEmptyVal(r[arg.property])).length;
          }
          const nums = rows
            .map((r) => r[arg.property])
            .filter((v) => !isEmptyVal(v))
            .map((v) => toNum(v));
          if (nums.length === 0) return 0;
          if (fn === 'SUM') return nums.reduce((acc, n) => acc + n, 0);
          if (fn === 'AVG') return nums.reduce((acc, n) => acc + n, 0) / nums.length;
          if (fn === 'MIN') return Math.min(...nums);
          if (fn === 'MAX') return Math.max(...nums);
        }
        if (fn === 'COUNT' && arg.kind === 'ident' && ctx.childRowsByTable?.[arg.name]) {
          return ctx.childRowsByTable[arg.name].length;
        }
      }

      switch (fn) {
        case 'IF': {
          const cond = toBool(evalAst(node.args[0], ctx));
          return cond ? evalAst(node.args[1], ctx) : evalAst(node.args[2], ctx);
        }
        case 'ROUND': {
          const val = toNum(evalAst(node.args[0], ctx));
          const dec = node.args[1] ? Math.max(0, Math.min(6, Math.trunc(toNum(evalAst(node.args[1], ctx))))) : 2;
          const factor = 10 ** dec;
          return Math.round((val + Number.EPSILON) * factor) / factor;
        }
        case 'ABS':
          return Math.abs(toNum(evalAst(node.args[0], ctx)));
        case 'FLOOR':
          return Math.floor(toNum(evalAst(node.args[0], ctx)));
        case 'CEIL':
          return Math.ceil(toNum(evalAst(node.args[0], ctx)));
        case 'MIN': {
          const vals = node.args.map((a) => toNum(evalAst(a, ctx)));
          return vals.length ? Math.min(...vals) : 0;
        }
        case 'MAX': {
          const vals = node.args.map((a) => toNum(evalAst(a, ctx)));
          return vals.length ? Math.max(...vals) : 0;
        }
        case 'COALESCE': {
          for (const a of node.args) {
            const v = evalAst(a, ctx);
            if (!isEmptyVal(v)) return v;
          }
          return 0;
        }
        case 'SUM': {
          return node.args.reduce((acc, a) => acc + toNum(evalAst(a, ctx)), 0);
        }
        case 'AVG': {
          if (node.args.length === 0) return 0;
          const total = node.args.reduce((acc, a) => acc + toNum(evalAst(a, ctx)), 0);
          return total / node.args.length;
        }
        case 'PERCENT': {
          const part = toNum(evalAst(node.args[0], ctx));
          const whole = toNum(evalAst(node.args[1], ctx));
          return whole === 0 ? 0 : (part / whole) * 100;
        }
        case 'PCT_OF': {
          const pct = toNum(evalAst(node.args[0], ctx));
          const base = toNum(evalAst(node.args[1], ctx));
          return (pct / 100) * base;
        }
        case 'CONCAT': {
          return node.args
            .map((a) => {
              const v = evalAst(a, ctx);
              return v === null || v === undefined || v === 0 && typeof v === 'number' ? (v === 0 ? '0' : '') : String(v);
            })
            .join('');
        }
        case 'COMBINE': {
          const sep = String(evalAst(node.args[0], ctx) ?? ' ');
          return node.args
            .slice(1)
            .map((a) => String(evalAst(a, ctx) ?? '').trim())
            .filter((s) => s !== '' && s !== '0')
            .join(sep);
        }
        case 'TODAY': {
          return new Date().toISOString().slice(0, 10);
        }
        case 'DATE_ADD': {
          const rawDate = String(evalAst(node.args[0], ctx) ?? '').trim();
          const days = Math.trunc(toNum(evalAst(node.args[1], ctx)));
          if (!rawDate) return '';
          const d = new Date(rawDate);
          if (Number.isNaN(d.getTime())) return '';
          d.setDate(d.getDate() + days);
          return d.toISOString().slice(0, 10);
        }
        case 'DATE_DIFF': {
          const endRaw = String(evalAst(node.args[0], ctx) ?? '').trim();
          const startRaw = String(evalAst(node.args[1], ctx) ?? '').trim();
          if (!endRaw || !startRaw) return 0;
          const endD = new Date(endRaw);
          const startD = new Date(startRaw);
          if (Number.isNaN(endD.getTime()) || Number.isNaN(startD.getTime())) return 0;
          return Math.round((endD.getTime() - startD.getTime()) / (1000 * 60 * 60 * 24));
        }
        case 'UPPER':
          return String(evalAst(node.args[0], ctx) ?? '').toUpperCase();
        case 'LOWER':
          return String(evalAst(node.args[0], ctx) ?? '').toLowerCase();
        case 'TRIM':
          return String(evalAst(node.args[0], ctx) ?? '').trim();
        default:
          return 0;
      }
    }
  }
}

export function evaluateFormula(
  expression: string,
  ctx: FormulaContext
): { ok: true; value: number | string | boolean } | { ok: false; error: string } {
  const trimmed = (expression || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Empty formula' };
  }
  try {
    const ast = new Parser(tokenize(trimmed)).parse();
    const raw = evalAst(ast, ctx);
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) return { ok: true, value: 0 };
      const rounded = Math.round((raw + Number.EPSILON) * 10000) / 10000;
      return { ok: true, value: rounded };
    }
    if (typeof raw === 'boolean' || typeof raw === 'string') {
      return { ok: true, value: raw };
    }
    return { ok: true, value: 0 };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Formula evaluation failed',
    };
  }
}

function topologicalOrder(dependencies: Map<string, string[]>): string[] {
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const result: string[] = [];

  const visit = (key: string) => {
    if (visited.has(key) || visiting.has(key)) return;
    visiting.add(key);
    for (const dep of dependencies.get(key) || []) {
      if (dependencies.has(dep)) visit(dep);
    }
    visiting.delete(key);
    visited.add(key);
    result.push(key);
  };

  for (const key of dependencies.keys()) {
    visit(key);
  }
  return result;
}

export function recomputeRowFormulas(
  columns: CustomChildTableColumn[],
  rowData: Record<string, unknown>
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...rowData };
  const formulaCols = columns.filter((c) => c.colType === 'formula' && c.formulaExpression);
  if (formulaCols.length === 0) return next;

  const deps = new Map<string, string[]>();
  const exprByKey = new Map<string, string>();
  for (const col of formulaCols) {
    const expr = (col.formulaExpression || '').trim();
    exprByKey.set(col.colKey, expr);
    const validation = validateFormulaSyntax(expr, { scope: 'child' });
    deps.set(col.colKey, validation.valid ? validation.referencedFields : []);
  }

  for (const colKey of topologicalOrder(deps)) {
    const expr = exprByKey.get(colKey);
    if (!expr) continue;
    const res = evaluateFormula(expr, { values: next });
    next[colKey] = res.ok ? res.value : 0;
  }
  return next;
}

export function recomputeAllChildTables(
  childTables: CustomModuleChildTableDef[],
  childRowsByTable: Record<string, CustomModuleChildRowItem[]>
): Record<string, CustomModuleChildRowItem[]> {
  const out: Record<string, CustomModuleChildRowItem[]> = {};
  for (const table of childTables) {
    const rows = childRowsByTable[table.tableKey] || [];
    out[table.tableKey] = rows.map((row, idx) => ({
      ...row,
      rowOrder: idx + 1,
      data: recomputeRowFormulas(table.columns || [], row.data || {}),
    }));
  }
  return out;
}

export function recomputeParentFormulas(
  fields: CustomModuleFieldDef[],
  parentData: Record<string, unknown>,
  childTables: CustomModuleChildTableDef[],
  childRowsByTable: Record<string, CustomModuleChildRowItem[]>
): Record<string, unknown> {
  const recomputedChild = recomputeAllChildTables(childTables, childRowsByTable);
  const childValuesByTable: Record<string, Array<Record<string, unknown>>> = {};
  for (const table of childTables) {
    childValuesByTable[table.tableKey] = (recomputedChild[table.tableKey] || []).map(
      (r) => r.data || {}
    );
  }

  const next: Record<string, unknown> = { ...parentData };
  const formulaFields = fields.filter(
    (f) => f.status === 'active' && f.fieldType === 'formula' && f.formulaExpression
  );
  if (formulaFields.length === 0) return next;

  const deps = new Map<string, string[]>();
  const exprByKey = new Map<string, string>();
  for (const f of formulaFields) {
    const expr = (f.formulaExpression || '').trim();
    exprByKey.set(f.fieldKey, expr);
    const validation = validateFormulaSyntax(expr, { scope: 'parent' });
    deps.set(f.fieldKey, validation.valid ? validation.referencedFields : []);
  }

  for (const fieldKey of topologicalOrder(deps)) {
    const expr = exprByKey.get(fieldKey);
    if (!expr) continue;
    const res = evaluateFormula(expr, {
      values: next,
      childRowsByTable: childValuesByTable,
    });
    next[fieldKey] = res.ok ? res.value : 0;
  }
  return next;
}

function evaluateSingleRule(rule: VisibilityRule, data: Record<string, unknown>): boolean {
  const raw = data[rule.fieldKey];
  const strVal =
    raw === null || raw === undefined
      ? ''
      : typeof raw === 'boolean'
        ? raw
          ? 'true'
          : 'false'
        : String(raw).trim();
  const target = (rule.value ?? '').trim();

  switch (rule.operator) {
    case 'is_empty':
      return strVal === '';
    case 'is_not_empty':
      return strVal !== '';
    case 'equals':
      return strVal.toLowerCase() === target.toLowerCase();
    case 'not_equals':
      return strVal.toLowerCase() !== target.toLowerCase();
    case 'contains':
      return target === '' ? false : strVal.toLowerCase().includes(target.toLowerCase());
    case 'gt': {
      const a = Number(strVal);
      const b = Number(target);
      return Number.isFinite(a) && Number.isFinite(b) && a > b;
    }
    case 'lt': {
      const a = Number(strVal);
      const b = Number(target);
      return Number.isFinite(a) && Number.isFinite(b) && a < b;
    }
    default:
      return true;
  }
}

export function evaluateVisibilityRules(
  visibilityRules: FieldVisibilityConfig | null | undefined,
  data: Record<string, unknown>
): boolean {
  if (!visibilityRules || !Array.isArray(visibilityRules.rules) || visibilityRules.rules.length === 0) {
    return true;
  }
  if (visibilityRules.match === 'any') {
    return visibilityRules.rules.some((r) => evaluateSingleRule(r, data));
  }
  return visibilityRules.rules.every((r) => evaluateSingleRule(r, data));
}

export interface FormulaPaletteHelper {
  id: string;
  label: string;
  category: 'Math' | 'Text' | 'Dates' | 'Logic';
  snippet: string;
  description: string;
}

export const BUILTIN_FORMULA_HELPERS: FormulaPaletteHelper[] = [
  { id: 'add', label: 'Add (+)', category: 'Math', snippet: ' + ', description: 'Add two values together' },
  { id: 'sub', label: 'Subtract (−)', category: 'Math', snippet: ' - ', description: 'Subtract second value from first' },
  { id: 'mul', label: 'Multiply (×)', category: 'Math', snippet: ' * ', description: 'Multiply two values' },
  { id: 'div', label: 'Divide (÷)', category: 'Math', snippet: ' / ', description: 'Safe division (returns 0 if divisor is 0)' },
  { id: 'pct_of', label: 'Percent Of', category: 'Math', snippet: 'PCT_OF(10, amount)', description: 'Calculate X% of a base amount' },
  { id: 'percent', label: 'Percentage (%)', category: 'Math', snippet: 'PERCENT(part, whole)', description: 'What % part is of whole' },
  { id: 'round', label: 'Round', category: 'Math', snippet: 'ROUND(value, 2)', description: 'Round to N decimal places' },
  { id: 'min', label: 'Min', category: 'Math', snippet: 'MIN(a, b)', description: 'Smallest of the listed numbers' },
  { id: 'max', label: 'Max', category: 'Math', snippet: 'MAX(a, b)', description: 'Largest of the listed numbers' },
  { id: 'avg', label: 'Average', category: 'Math', snippet: 'AVG(a, b)', description: 'Average of listed numbers' },
  { id: 'combine', label: 'Combine Text', category: 'Text', snippet: 'COMBINE(" - ", field1, field2)', description: 'Join text fields with a separator' },
  { id: 'date_add', label: 'Date + Days', category: 'Dates', snippet: 'DATE_ADD(dateField, 30)', description: 'Add days to a YYYY-MM-DD date' },
  { id: 'date_diff', label: 'Days Between', category: 'Dates', snippet: 'DATE_DIFF(endDate, startDate)', description: 'Days difference between two dates' },
  { id: 'if_else', label: 'If / Else', category: 'Logic', snippet: 'IF(amount > 50000, "High", "Normal")', description: 'Return one value if condition is true, else another' },
];

export function validateBuiltinFormulas(
  fields: FormFieldConfig[]
): { valid: true } | { valid: false; error: string } {
  const allowedKeys = fields
    .filter((f) => !isVisualHelperFieldType(f.fieldType))
    .map((f) => f.key);

  const deps = new Map<string, string[]>();
  for (const field of fields) {
    const expr = (field.formulaExpression || '').trim();
    if (!expr && field.fieldType !== 'formula') continue;
    if (field.fieldType === 'formula' && !expr) {
      return {
        valid: false,
        error: `Calculated formula field "${field.label}" needs a formula expression.`,
      };
    }
    const syntax = validateFormulaSyntax(expr, {
      scope: 'parent',
      allowedFieldKeys: allowedKeys,
    });
    if (!syntax.valid) {
      return {
        valid: false,
        error: `Formula error on "${field.label}": ${syntax.error}`,
      };
    }
    if (syntax.referencedFields.includes(field.key)) {
      return {
        valid: false,
        error: `Circular formula on "${field.label}": a field cannot reference itself.`,
      };
    }
    deps.set(field.key, syntax.referencedFields);
  }

  const cycle = detectFormulaCycle(deps);
  if (cycle.hasCycle) {
    const labelMap = new Map(fields.map((f) => [f.key, f.label]));
    const readable = (cycle.cyclePath || []).map((k) => labelMap.get(k) || k).join(' → ');
    return {
      valid: false,
      error: `Circular formula loop detected: ${readable}. Remove one dependency to fix.`,
    };
  }
  return { valid: true };
}

export function recomputeBuiltinFormulas(params: {
  fields: FormFieldConfig[];
  standardValues: Record<string, unknown>;
  customFields: Record<string, unknown>;
}): {
  standardPatch: Record<string, string>;
  customFieldsPatch: Record<string, unknown>;
} {
  const { fields, standardValues, customFields } = params;
  const formulaFields = fields.filter(
    (f) =>
      f.visible !== false &&
      !isVisualHelperFieldType(f.fieldType) &&
      typeof f.formulaExpression === 'string' &&
      f.formulaExpression.trim().length > 0 &&
      (f.isCustom || f.key.startsWith('cf_') || f.fieldType === 'formula')
  );

  const standardPatch: Record<string, string> = {};
  const customFieldsPatch: Record<string, unknown> = {};
  if (formulaFields.length === 0) {
    return { standardPatch, customFieldsPatch };
  }

  const combined: Record<string, unknown> = {
    ...standardValues,
    ...customFields,
  };

  const deps = new Map<string, string[]>();
  const fieldByKey = new Map<string, FormFieldConfig>();
  for (const f of formulaFields) {
    fieldByKey.set(f.key, f);
    const expr = (f.formulaExpression || '').trim();
    const res = validateFormulaSyntax(expr, { scope: 'parent' });
    deps.set(f.key, res.valid ? res.referencedFields : []);
  }

  for (const key of topologicalOrder(deps)) {
    const f = fieldByKey.get(key);
    const expr = (f?.formulaExpression || '').trim();
    if (!f || !expr) continue;
    const evalRes = evaluateFormula(expr, { values: combined });
    if (!evalRes.ok) continue;

    let nextVal: unknown = evalRes.value;
    if (
      typeof nextVal === 'number' &&
      (f.fieldType === 'currency' || f.fieldType === 'decimal' || f.fieldType === 'percentage')
    ) {
      nextVal = Math.round((nextVal + Number.EPSILON) * 100) / 100;
    }

    combined[key] = nextVal;
    const isCustom = Boolean(f.isCustom || key.startsWith('cf_'));
    if (isCustom) {
      if (String(customFields[key] ?? '') !== String(nextVal ?? '')) {
        customFieldsPatch[key] = nextVal;
      }
    } else if (!f.lockedRequired && !f.lockedVisible) {
      if (String(standardValues[key] ?? '') !== String(nextVal ?? '')) {
        standardPatch[key] = String(nextVal ?? '');
      }
    }
  }

  return { standardPatch, customFieldsPatch };
}

function evaluateConditionalCriterion(
  criterion: ConditionalCriterion,
  values: Record<string, unknown>
): boolean {
  const raw = values[criterion.fieldKey];
  const strVal =
    raw === null || raw === undefined
      ? ''
      : typeof raw === 'boolean'
        ? raw
          ? 'true'
          : 'false'
        : Array.isArray(raw)
          ? raw.join(', ')
          : String(raw).trim();
  const target = (criterion.value ?? '').trim();

  switch (criterion.operator) {
    case 'is_empty':
      return strVal === '';
    case 'is_not_empty':
      return strVal !== '';
    case 'equals':
      return strVal.toLowerCase() === target.toLowerCase();
    case 'not_equals':
      return strVal.toLowerCase() !== target.toLowerCase();
    case 'contains':
      return target === '' ? false : strVal.toLowerCase().includes(target.toLowerCase());
    case 'not_contains':
      return target === '' ? true : !strVal.toLowerCase().includes(target.toLowerCase());
    case 'starts_with':
      return target === '' ? false : strVal.toLowerCase().startsWith(target.toLowerCase());
    case 'gt': {
      const a = Number(strVal);
      const b = Number(target);
      return Number.isFinite(a) && Number.isFinite(b) && a > b;
    }
    case 'gte': {
      const a = Number(strVal);
      const b = Number(target);
      return Number.isFinite(a) && Number.isFinite(b) && a >= b;
    }
    case 'lt': {
      const a = Number(strVal);
      const b = Number(target);
      return Number.isFinite(a) && Number.isFinite(b) && a < b;
    }
    case 'lte': {
      const a = Number(strVal);
      const b = Number(target);
      return Number.isFinite(a) && Number.isFinite(b) && a <= b;
    }
    default:
      return false;
  }
}

export interface EvaluatedConditionalState {
  hiddenFields: Set<string>;
  shownFields: Set<string>;
  requiredFields: Set<string>;
  optionalFields: Set<string>;
  lockedFields: Set<string>;
  unlockedFields: Set<string>;
  setValues: Record<string, string>;
  warnings: Array<{ ruleId: string; ruleName: string; fieldKey?: string; message: string }>;
  blockingErrors: Array<{ ruleId: string; ruleName: string; fieldKey?: string; message: string }>;
  triggeredRuleIds: string[];
}

export function evaluateConditionalRules(
  rules: BuiltinConditionalRule[] | undefined | null,
  values: Record<string, unknown>,
  fields: FormFieldConfig[] = []
): EvaluatedConditionalState {
  const hiddenFields = new Set<string>();
  const shownFields = new Set<string>();
  const requiredFields = new Set<string>();
  const optionalFields = new Set<string>();
  const lockedFields = new Set<string>();
  const unlockedFields = new Set<string>();
  const setValues: Record<string, string> = {};
  const warnings: EvaluatedConditionalState['warnings'] = [];
  const blockingErrors: EvaluatedConditionalState['blockingErrors'] = [];
  const triggeredRuleIds: string[] = [];

  if (!rules || !Array.isArray(rules) || rules.length === 0) {
    return {
      hiddenFields,
      shownFields,
      requiredFields,
      optionalFields,
      lockedFields,
      unlockedFields,
      setValues,
      warnings,
      blockingErrors,
      triggeredRuleIds,
    };
  }

  const fieldMap = new Map(fields.map((f) => [f.key, f]));

  for (const rule of rules) {
    if (!rule || rule.enabled === false) continue;
    const criteria = Array.isArray(rule.conditions) ? rule.conditions : [];
    const matched =
      criteria.length === 0
        ? true
        : rule.match === 'any'
          ? criteria.some((c) => evaluateConditionalCriterion(c, values))
          : criteria.every((c) => evaluateConditionalCriterion(c, values));

    if (!matched) continue;
    triggeredRuleIds.push(rule.id);

    for (const action of (rule.actions || []) as ConditionalAction[]) {
      const targetKey = (action.targetFieldKey || '').trim();
      const targetField = targetKey ? fieldMap.get(targetKey) : undefined;

      switch (action.type) {
        case 'hide':
          if (targetKey && !targetField?.lockedVisible) {
            hiddenFields.add(targetKey);
            shownFields.delete(targetKey);
          }
          break;
        case 'show':
          if (targetKey) {
            shownFields.add(targetKey);
            hiddenFields.delete(targetKey);
          }
          break;
        case 'require':
          if (targetKey) {
            requiredFields.add(targetKey);
            optionalFields.delete(targetKey);
          }
          break;
        case 'optional':
          if (targetKey && !targetField?.lockedRequired) {
            optionalFields.add(targetKey);
            requiredFields.delete(targetKey);
          }
          break;
        case 'lock':
          if (targetKey) {
            lockedFields.add(targetKey);
            unlockedFields.delete(targetKey);
          }
          break;
        case 'unlock':
          if (targetKey) {
            unlockedFields.add(targetKey);
            lockedFields.delete(targetKey);
          }
          break;
        case 'set_value':
          if (targetKey && action.value !== undefined) {
            setValues[targetKey] = action.value;
          }
          break;
        case 'warn':
          if (action.message?.trim()) {
            warnings.push({
              ruleId: rule.id,
              ruleName: rule.name,
              fieldKey: targetKey || undefined,
              message: action.message.trim(),
            });
          }
          break;
        case 'block_save':
          if (action.message?.trim()) {
            blockingErrors.push({
              ruleId: rule.id,
              ruleName: rule.name,
              fieldKey: targetKey || undefined,
              message: action.message.trim(),
            });
          }
          break;
      }
    }
  }

  return {
    hiddenFields,
    shownFields,
    requiredFields,
    optionalFields,
    lockedFields,
    unlockedFields,
    setValues,
    warnings,
    blockingErrors,
    triggeredRuleIds,
  };
}
