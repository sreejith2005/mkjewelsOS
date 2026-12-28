/**
 * Query Studio (owner brief 2026-12-19): ask for data in plain language, a visual builder or a
 * documented read-only SQL subset, see the interpreted query, run it, save it and run it again.
 *
 * Security model: nothing here executes SQL. Every mode produces the same typed QuerySpec, whose
 * filter is the existing customer table filter (public.customer_table, migration 0454). The server
 * runs it through public.query_studio_run (migration 0586), which checks query_studio.run and then
 * calls the customer table as the signed-in person, so the existing scope, masking, access limits
 * and field checks all still apply. Field names come only from the server's field catalogue.
 */
import { CUSTOMER_MAX_COLUMNS, DEFAULT_CUSTOMER_TABLE_COLUMNS, EMPTY_CUSTOMER_TABLE_STATE, customerFilterValueKind, type CustomerFieldType, type CustomerFilterCondition, type CustomerFilterGroup, type CustomerFilterOperator, type CustomerTableField, type CustomerTableSort, type CustomerTableState } from "../customerMaster/table";

export const QUERY_SPEC_VERSION = 1;
/** The datasets Query Studio can read. v1: the main client database (CRM V1). */
export type QueryDataset = "customers";
export const QUERY_DATASETS: Readonly<Record<QueryDataset, Readonly<{ label: string; table: string; book: "main" }>>> = {
  customers: { label: "Client database (CRM V1)", table: "customers", book: "main" },
};
export const QUERY_MAX_LIMIT = 500;

export type QuerySpec = Readonly<{
  version: typeof QUERY_SPEC_VERSION;
  dataset: QueryDataset;
  columns: readonly string[];
  filter: CustomerFilterGroup;
  sort: readonly CustomerTableSort[];
  /** Rows shown at most (the table pages through them); null = every matching row, a page at a time. */
  limit: number | null;
}>;

export class QueryError extends Error {
  constructor(message: string, readonly position: number | null = null) { super(message); this.name = "QueryError"; }
}

let nextId = 0;
const id = () => `q${(nextId += 1)}`;

export function emptyQuerySpec(): QuerySpec {
  return { version: QUERY_SPEC_VERSION, dataset: "customers", columns: [...DEFAULT_CUSTOMER_TABLE_COLUMNS], filter: { id: id(), match: "all", items: [] }, sort: [], limit: null };
}

/** The customer table request state for a spec (franchise and search stay empty: the server applies the person's scope). */
export function querySpecTableState(spec: QuerySpec): CustomerTableState {
  return { ...EMPTY_CUSTOMER_TABLE_STATE, columns: spec.columns, filter: spec.filter, sort: spec.sort };
}

/**
 * Checks a spec against the current field catalogue (a saved query is checked again on every use, so a removed
 * field or a field the person may no longer read makes it unavailable instead of failing silently).
 */
export function validateQuerySpec(spec: unknown, fields: readonly CustomerTableField[]): QuerySpec {
  if (!spec || typeof spec !== "object") throw new QueryError("This query is not readable.");
  const value = spec as Partial<QuerySpec>;
  if (value.version !== QUERY_SPEC_VERSION) throw new QueryError("This query was saved by an older version and must be opened and saved again.");
  if (value.dataset !== "customers") throw new QueryError("This query reads a dataset that is not available.");
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const columns = Array.isArray(value.columns) ? value.columns.filter((key): key is string => typeof key === "string") : [];
  if (!columns.length) throw new QueryError("Choose at least one column.");
  if (columns.length > CUSTOMER_MAX_COLUMNS) throw new QueryError(`At most ${CUSTOMER_MAX_COLUMNS} columns.`);
  for (const key of columns) if (!byKey.has(key)) throw new QueryError(`The column "${key}" is not available to you.`);
  const sort = Array.isArray(value.sort) ? value.sort : [];
  for (const item of sort) {
    const field = byKey.get(item?.field);
    if (!field || !field.sortable || (item.dir !== "asc" && item.dir !== "desc")) throw new QueryError(`Cannot sort by "${String(item?.field)}".`);
  }
  const checkGroup = (group: CustomerFilterGroup, depth: number): void => {
    if (depth > 4) throw new QueryError("Conditions are nested too deeply (at most 4 levels).");
    if (group.match !== "all" && group.match !== "any") throw new QueryError("A condition group must match all or any.");
    for (const item of group.items) {
      if ("items" in item) { checkGroup(item, depth + 1); continue; }
      const field = byKey.get(item.field);
      if (!field || !field.filterable) throw new QueryError(`Cannot filter on "${item.field}".`);
      if (!operatorsFor(field.type).includes(item.op)) throw new QueryError(`"${field.label}" cannot use that comparison.`);
    }
  };
  if (!value.filter || !Array.isArray(value.filter.items)) throw new QueryError("This query has no conditions block.");
  checkGroup(value.filter, 1);
  const limit = value.limit === null || value.limit === undefined ? null : Number(value.limit);
  if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > QUERY_MAX_LIMIT)) throw new QueryError(`LIMIT must be between 1 and ${QUERY_MAX_LIMIT}.`);
  return { version: QUERY_SPEC_VERSION, dataset: "customers", columns, filter: value.filter, sort, limit };
}

const OPS: Record<CustomerFieldType, readonly CustomerFilterOperator[]> = {
  text: ["is_any_of", "is_none_of", "contains", "not_contains", "is_empty", "is_not_empty"],
  list: ["has_any_of", "has_none_of", "contains", "is_empty", "is_not_empty"],
  number: ["eq", "gt", "gte", "lt", "lte", "between", "is_empty", "is_not_empty"],
  date: ["in_last_days", "more_than_days_ago", "in_next_days", "in_this_month", "in_next_month", "comes_in_days", "on", "before", "after", "between", "is_empty", "is_not_empty"],
  datetime: ["in_last_days", "more_than_days_ago", "in_next_days", "on", "before", "after", "between", "is_empty", "is_not_empty"],
  boolean: ["is_true", "is_false"],
};
function operatorsFor(type: CustomerFieldType): readonly CustomerFilterOperator[] { return OPS[type]; }

/* ------------------------------------------------------------------------------------------------
 * SQL subset. Grammar (case-insensitive keywords, one statement, no comments or semicolons):
 *   SELECT ( * | column {, column} ) FROM customers
 *     [ WHERE condition ] [ ORDER BY column [ASC|DESC] {, column [ASC|DESC]} ] [ LIMIT n ]
 *   condition := and { OR and }     and := not { AND not }     not := [NOT] ( '(' condition ')' | test )
 *   test := column ( = | != | <> ) value | column ( > | >= | < | <= ) value
 *         | column [NOT] IN ( value {, value} ) | column [NOT] LIKE '%text%'
 *         | column IS [NOT] NULL | column BETWEEN value AND value
 *         | column WITHIN ( LAST | NEXT ) n DAYS | column OLDER THAN n DAYS
 *         | column YEARLY WITHIN ( THIS MONTH | NEXT MONTH | NEXT n DAYS )
 *   value := 'text' | number | TRUE | FALSE | DATE 'YYYY-MM-DD' | 'YYYY-MM-DD'
 * ---------------------------------------------------------------------------------------------- */

type Token = Readonly<{ kind: "word" | "string" | "number" | "symbol"; text: string; at: number }>;

const KEYWORDS = new Set(["select", "from", "where", "order", "by", "asc", "desc", "limit", "and", "or", "not", "in", "like", "is", "null", "between", "true", "false", "within", "last", "next", "days", "day", "older", "than", "date", "yearly", "this", "month"]);
const FORBIDDEN = new Set(["insert", "update", "delete", "drop", "alter", "create", "truncate", "grant", "revoke", "copy", "execute", "exec", "call", "do", "union", "intersect", "except", "join", "with", "into", "returning", "set", "vacuum", "analyze", "listen", "notify", "lock", "pg_sleep", "group", "having", "offset", "fetch", "window", "over"]);

export function tokenizeQuerySql(source: string): Token[] {
  if (source.length > 4000) throw new QueryError("The query is too long (at most 4,000 characters).");
  const tokens: Token[] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index] ?? "";
    if (/\s/.test(char)) { index += 1; continue; }
    if (source.startsWith("--", index) || source.startsWith("/*", index)) throw new QueryError("Comments are not allowed.", index);
    if (char === ";") throw new QueryError("Only one statement, without a semicolon.", index);
    if (char === "'") {
      let end = index + 1; let text = "";
      while (end < source.length) {
        if (source[end] === "'" && source[end + 1] === "'") { text += "'"; end += 2; continue; }
        if (source[end] === "'") break;
        text += source[end]; end += 1;
      }
      if (end >= source.length) throw new QueryError("A text value is missing its closing quote.", index);
      tokens.push({ kind: "string", text, at: index }); index = end + 1; continue;
    }
    if (char === '"' || char === "`" || char === "$" || char === "\\") throw new QueryError(`"${char}" is not allowed; write column names plainly and text in single quotes.`, index);
    const number = /^-?\d+(\.\d+)?/.exec(source.slice(index));
    if (number && (char !== "-" || /\d/.test(source[index + 1] ?? ""))) { tokens.push({ kind: "number", text: number[0], at: index }); index += number[0].length; continue; }
    const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(index));
    if (word) {
      const lower = word[0].toLowerCase();
      if (FORBIDDEN.has(lower)) throw new QueryError(`"${word[0]}" is not allowed here: Query Studio only reads with SELECT … FROM customers.`, index);
      tokens.push({ kind: "word", text: word[0], at: index }); index += word[0].length; continue;
    }
    const symbol = /^(<>|!=|>=|<=|=|>|<|\(|\)|,|\*)/.exec(source.slice(index));
    if (symbol) { tokens.push({ kind: "symbol", text: symbol[0], at: index }); index += symbol[0].length; continue; }
    if (char === ".") throw new QueryError("Schema or table prefixes are not allowed: the only table is customers.", index);
    throw new QueryError(`Unexpected "${char}".`, index);
  }
  return tokens;
}

/** Turns supported SQL into a QuerySpec, checking every column and comparison against the catalogue. */
export function parseQuerySql(source: string, fields: readonly CustomerTableField[]): QuerySpec {
  const tokens = tokenizeQuerySql(source);
  const byKey = new Map(fields.map((field) => [field.key.toLowerCase(), field]));
  let position = 0;
  const peek = (offset = 0) => tokens[position + offset];
  const at = () => peek()?.at ?? source.length;
  const isWord = (word: string, offset = 0) => peek(offset)?.kind === "word" && peek(offset)?.text.toLowerCase() === word;
  const isSymbol = (symbol: string) => peek()?.kind === "symbol" && peek()?.text === symbol;
  const expectWord = (word: string) => { if (!isWord(word)) throw new QueryError(`Expected ${word.toUpperCase()}.`, at()); position += 1; };
  const expectSymbol = (symbol: string) => { if (!isSymbol(symbol)) throw new QueryError(`Expected "${symbol}".`, at()); position += 1; };
  const column = (): CustomerTableField => {
    const token = peek();
    if (!token || token.kind !== "word" || KEYWORDS.has(token.text.toLowerCase())) throw new QueryError("Expected a column name.", at());
    if (peek(1)?.kind === "symbol" && peek(1)?.text === "(") throw new QueryError(`Functions such as "${token.text}(…)" are not allowed.`, token.at);
    const field = byKey.get(token.text.toLowerCase());
    if (!field) throw new QueryError(`There is no column "${token.text}" you can read. Open the field list to see the names.`, token.at);
    position += 1;
    return field;
  };
  const value = (): string => {
    const token = peek();
    if (!token) throw new QueryError("Expected a value.", at());
    if (isWord("date") && peek(1)?.kind === "string") { position += 2; return peek(-1)?.text ?? ""; }
    if (token.kind === "string" || token.kind === "number") { position += 1; return token.text; }
    if (isWord("true") || isWord("false")) { position += 1; return token.text.toLowerCase(); }
    if (token.kind === "word" && token.text.toLowerCase() === "select") throw new QueryError("Subqueries are not allowed.", token.at);
    throw new QueryError("Expected a value: text in single quotes, a number, TRUE or FALSE.", token.at);
  };
  const days = (): string => {
    const token = peek();
    if (token?.kind !== "number" || !/^\d{1,5}$/.test(token.text)) throw new QueryError("Expected a whole number of days.", at());
    position += 1;
    if (isWord("days") || isWord("day")) position += 1; else throw new QueryError("Expected DAYS.", at());
    return token.text;
  };
  const isoDate = (text: string, where: number) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new QueryError("Dates are written 'YYYY-MM-DD'.", where); return text; };

  const condition = (field: CustomerTableField, op: CustomerFilterOperator, raw: CustomerFilterCondition["value"], where: number): CustomerFilterCondition => {
    if (!field.filterable) throw new QueryError(`"${field.label}" cannot be filtered.`, where);
    if (!operatorsFor(field.type).includes(op)) throw new QueryError(`"${field.label}" (${field.type}) cannot be compared that way.`, where);
    if ((field.type === "date" || field.type === "datetime") && (op === "on" || op === "before" || op === "after")) isoDate(String(raw), where);
    if (customerFilterValueKind(op) === "number" && !Number.isFinite(Number(raw))) throw new QueryError(`"${field.label}" needs a number.`, where);
    return { id: id(), field: field.key, op, value: raw };
  };

  const test = (): CustomerFilterCondition => {
    const where = at();
    const field = column();
    const textLike = field.type === "text" || field.type === "list";
    const anyOf: CustomerFilterOperator = field.type === "list" ? "has_any_of" : "is_any_of";
    const noneOf: CustomerFilterOperator = field.type === "list" ? "has_none_of" : "is_none_of";
    if (isWord("is")) {
      position += 1;
      const negate = isWord("not"); if (negate) position += 1;
      expectWord("null");
      return condition(field, negate ? "is_not_empty" : "is_empty", null, where);
    }
    const negate = isWord("not") && (isWord("in", 1) || isWord("like", 1) || isWord("between", 1)); if (negate) position += 1;
    if (isWord("in")) {
      position += 1; expectSymbol("(");
      const values = [value()];
      while (isSymbol(",")) { position += 1; values.push(value()); }
      expectSymbol(")");
      if (!textLike) throw new QueryError(`IN works on text columns; "${field.label}" is ${field.type}.`, where);
      return condition(field, negate ? noneOf : anyOf, values, where);
    }
    if (isWord("like")) {
      position += 1;
      const token = peek();
      if (token?.kind !== "string") throw new QueryError("LIKE needs a text pattern such as '%gold%'.", at());
      position += 1;
      const match = /^%([^%_]+)%$/.exec(token.text);
      if (!match?.[1]) throw new QueryError("Only the pattern '%text%' (contains) is supported.", token.at);
      if (negate && field.type === "list") throw new QueryError(`NOT LIKE is not available for "${field.label}".`, where);
      return condition(field, negate ? "not_contains" : "contains", match[1], where);
    }
    if (isWord("between")) {
      if (negate) throw new QueryError("NOT BETWEEN is not supported.", where);
      position += 1; const from = value(); expectWord("and"); const to = value();
      return condition(field, "between", [from, to], where);
    }
    if (isWord("yearly")) {
      position += 1; expectWord("within");
      const now = isWord("this"); if (!now && !isWord("next")) throw new QueryError("Write YEARLY WITHIN THIS MONTH, NEXT MONTH or NEXT n DAYS.", at());
      position += 1;
      if (isWord("month")) { position += 1; return condition(field, now ? "in_this_month" : "in_next_month", null, where); }
      if (now) throw new QueryError("Expected MONTH.", at());
      return condition(field, "comes_in_days", days(), where);
    }
    if (isWord("within")) {
      position += 1;
      if (isWord("last")) { position += 1; return condition(field, "in_last_days", days(), where); }
      if (isWord("next")) { position += 1; return condition(field, "in_next_days", days(), where); }
      throw new QueryError("Write WITHIN LAST n DAYS or WITHIN NEXT n DAYS.", at());
    }
    if (isWord("older")) { position += 1; expectWord("than"); return condition(field, "more_than_days_ago", days(), where); }
    const symbol = peek();
    if (symbol?.kind !== "symbol" || !["=", "!=", "<>", ">", ">=", "<", "<="].includes(symbol.text)) throw new QueryError("Expected a comparison (=, !=, >, <, IN, LIKE, IS NULL, BETWEEN, WITHIN).", at());
    position += 1;
    const raw = value();
    const equal = symbol.text === "=";
    const notEqual = symbol.text === "!=" || symbol.text === "<>";
    if (field.type === "boolean") {
      if (!equal && !notEqual) throw new QueryError(`"${field.label}" is yes/no: use = TRUE or = FALSE.`, where);
      const truthy = raw === "true" ? !notEqual : raw === "false" ? notEqual : null;
      if (truthy === null) throw new QueryError(`"${field.label}" is yes/no: use TRUE or FALSE.`, where);
      return condition(field, truthy ? "is_true" : "is_false", null, where);
    }
    if (textLike) {
      if (equal) return condition(field, anyOf, [raw], where);
      if (notEqual) return condition(field, noneOf, [raw], where);
      throw new QueryError(`"${field.label}" is text: use =, !=, IN or LIKE.`, where);
    }
    if (field.type === "number") {
      const op: CustomerFilterOperator | undefined = ({ "=": "eq", ">": "gt", ">=": "gte", "<": "lt", "<=": "lte" } as const)[symbol.text as "=" | ">" | ">=" | "<" | "<="];
      if (!op) throw new QueryError(`"${field.label}": != is not supported for numbers.`, where);
      return condition(field, op, raw, where);
    }
    const dateOp: CustomerFilterOperator | undefined = ({ "=": "on", ">": "after", "<": "before" } as const)[symbol.text as "=" | ">" | "<"];
    if (!dateOp) throw new QueryError(`"${field.label}" is a date: use =, >, <, BETWEEN or WITHIN.`, where);
    return condition(field, dateOp, raw, where);
  };

  type Node = CustomerFilterCondition | CustomerFilterGroup;
  const negateNode = (node: Node, where: number): Node => {
    if ("items" in node) throw new QueryError("NOT ( … ) around a group is not supported; negate each test instead.", where);
    const flipped: Partial<Record<CustomerFilterOperator, CustomerFilterOperator>> = { is_any_of: "is_none_of", is_none_of: "is_any_of", has_any_of: "has_none_of", has_none_of: "has_any_of", contains: "not_contains", not_contains: "contains", is_empty: "is_not_empty", is_not_empty: "is_empty", is_true: "is_false", is_false: "is_true" };
    const op = flipped[node.op];
    if (!op) throw new QueryError("That test cannot be negated with NOT.", where);
    return { ...node, op };
  };
  let depth = 0;
  const notExpr = (): Node => {
    const where = at();
    if (isWord("not")) { position += 1; return negateNode(notExpr(), where); }
    if (isSymbol("(")) {
      position += 1; depth += 1;
      if (depth > 4) throw new QueryError("Brackets are nested too deeply.", where);
      if (isWord("select")) throw new QueryError("Subqueries are not allowed.", at());
      const inner = orExpr(); expectSymbol(")"); depth -= 1;
      return inner;
    }
    return test();
  };
  const combine = (match: "all" | "any", items: Node[]): Node => items.length === 1 ? items[0] as Node : { id: id(), match, items: items.flatMap((item) => "items" in item && item.match === match ? item.items : [item]) };
  const andExpr = (): Node => { const items = [notExpr()]; while (isWord("and")) { position += 1; items.push(notExpr()); } return combine("all", items); };
  const orExpr = (): Node => { const items = [andExpr()]; while (isWord("or")) { position += 1; items.push(andExpr()); } return combine("any", items); };

  expectWord("select");
  const columns: string[] = [];
  if (isSymbol("*")) { position += 1; columns.push(...DEFAULT_CUSTOMER_TABLE_COLUMNS.filter((key) => byKey.has(key))); }
  else { columns.push(column().key); while (isSymbol(",")) { position += 1; columns.push(column().key); } }
  expectWord("from");
  const table = peek();
  if (!table || table.kind !== "word" || table.text.toLowerCase() !== "customers") throw new QueryError("The only table is customers (the client database).", at());
  position += 1;
  let filter: CustomerFilterGroup = { id: id(), match: "all", items: [] };
  if (isWord("where")) {
    position += 1;
    const node = orExpr();
    filter = "items" in node ? node : { id: id(), match: "all", items: [node] };
  }
  const sort: CustomerTableSort[] = [];
  if (isWord("order")) {
    position += 1; expectWord("by");
    do {
      if (sort.length) position += 1;
      const where = at();
      const field = column();
      if (!field.sortable) throw new QueryError(`Cannot sort by "${field.label}".`, where);
      let dir: "asc" | "desc" = "asc";
      if (isWord("asc")) position += 1; else if (isWord("desc")) { position += 1; dir = "desc"; }
      sort.push({ field: field.key, dir });
    } while (isSymbol(","));
  }
  let limit: number | null = null;
  if (isWord("limit")) {
    position += 1;
    const token = peek();
    if (token?.kind !== "number" || !/^\d+$/.test(token.text)) throw new QueryError("LIMIT needs a whole number.", at());
    limit = Number(token.text); position += 1;
    if (limit < 1 || limit > QUERY_MAX_LIMIT) throw new QueryError(`LIMIT must be between 1 and ${QUERY_MAX_LIMIT}.`, token.at);
  }
  if (position < tokens.length) throw new QueryError(`Unexpected "${peek()?.text}". Supported after the conditions: ORDER BY and LIMIT.`, at());
  return validateQuerySpec({ version: QUERY_SPEC_VERSION, dataset: "customers", columns: [...new Set(columns)], filter, sort, limit }, fields);
}

const quote = (text: string) => `'${String(text).replace(/'/g, "''")}'`;

/** Writes a spec back as SQL (shown beside the builder and the plain-language answer, and editable). */
export function querySpecToSql(spec: QuerySpec): string {
  const node = (item: CustomerFilterCondition | CustomerFilterGroup, top: boolean): string => {
    if ("items" in item) {
      const parts = item.items.map((child) => node(child, false)).filter(Boolean);
      if (!parts.length) return "";
      const joined = parts.join(item.match === "all" ? " AND " : " OR ");
      return top || parts.length === 1 ? joined : `(${joined})`;
    }
    const value = item.value;
    const list = Array.isArray(value) ? value.map((part) => quote(String(part))).join(", ") : "";
    switch (item.op) {
      case "is_any_of": case "has_any_of": return Array.isArray(value) && value.length === 1 ? `${item.field} = ${quote(String(value[0]))}` : `${item.field} IN (${list})`;
      case "is_none_of": case "has_none_of": return Array.isArray(value) && value.length === 1 ? `${item.field} != ${quote(String(value[0]))}` : `${item.field} NOT IN (${list})`;
      case "contains": return `${item.field} LIKE ${quote(`%${String(value)}%`)}`;
      case "not_contains": return `${item.field} NOT LIKE ${quote(`%${String(value)}%`)}`;
      case "is_empty": return `${item.field} IS NULL`;
      case "is_not_empty": return `${item.field} IS NOT NULL`;
      case "is_true": return `${item.field} = TRUE`;
      case "is_false": return `${item.field} = FALSE`;
      case "eq": return `${item.field} = ${String(value)}`;
      case "gt": return `${item.field} > ${String(value)}`;
      case "gte": return `${item.field} >= ${String(value)}`;
      case "lt": return `${item.field} < ${String(value)}`;
      case "lte": return `${item.field} <= ${String(value)}`;
      case "between": return Array.isArray(value) ? `${item.field} BETWEEN ${quote(String(value[0]))} AND ${quote(String(value[1]))}` : "";
      case "on": return `${item.field} = ${quote(String(value))}`;
      case "before": return `${item.field} < ${quote(String(value))}`;
      case "after": return `${item.field} > ${quote(String(value))}`;
      case "in_last_days": return `${item.field} WITHIN LAST ${String(value)} DAYS`;
      case "in_next_days": return `${item.field} WITHIN NEXT ${String(value)} DAYS`;
      case "in_this_month": return `${item.field} YEARLY WITHIN THIS MONTH`;
      case "in_next_month": return `${item.field} YEARLY WITHIN NEXT MONTH`;
      case "comes_in_days": return `${item.field} YEARLY WITHIN NEXT ${String(value)} DAYS`;
      case "more_than_days_ago": return `${item.field} OLDER THAN ${String(value)} DAYS`;
    }
  };
  const where = node(spec.filter, true);
  return [
    `SELECT ${spec.columns.join(", ")}`,
    "FROM customers",
    where ? `WHERE ${where}` : null,
    spec.sort.length ? `ORDER BY ${spec.sort.map((item) => `${item.field} ${item.dir.toUpperCase()}`).join(", ")}` : null,
    spec.limit ? `LIMIT ${spec.limit}` : null,
  ].filter(Boolean).join("\n");
}

/** A short human reading of a spec ("Clients where City is Mumbai, newest first"). */
export function describeQuerySpec(spec: QuerySpec, fields: readonly CustomerTableField[]): string {
  const label = (key: string) => fields.find((field) => field.key === key)?.label ?? key;
  const sql = querySpecToSql(spec);
  const where = /\nWHERE ([\s\S]*?)(\nORDER BY|\nLIMIT|$)/.exec(sql)?.[1];
  const text = where ? where.replace(/\b([a-z_][a-z0-9_]*)\b(?= (=|!=|IN|NOT|LIKE|IS|BETWEEN|WITHIN|OLDER|>|<))/g, (key) => label(key)) : "every client you can see";
  return `${QUERY_DATASETS[spec.dataset].label}: ${text}${spec.limit ? ` (first ${spec.limit})` : ""}`;
}

/** A typed value on a standardized field ("Mumbai" on City) that must become its reference code ("place:mumbai") before running. */
export type QueryValueTerm = Readonly<{ conditionId: string; field: string; value: string }>;

const VALUE_OPERATORS = new Set<CustomerFilterOperator>(["is_any_of", "is_none_of", "has_any_of", "has_none_of"]);
const isCode = (value: string) => value.includes(":") || value.startsWith("@");

/** The typed values on standardized fields that are not codes yet (the page looks each one up in the field's values). */
export function queryValueTerms(spec: QuerySpec, fields: readonly CustomerTableField[]): QueryValueTerm[] {
  const standardized = new Set(fields.filter((field) => field.standardized).map((field) => field.key));
  const out: QueryValueTerm[] = [];
  const walk = (group: CustomerFilterGroup) => {
    for (const item of group.items) {
      if ("items" in item) { walk(item); continue; }
      if (!standardized.has(item.field) || !VALUE_OPERATORS.has(item.op) || !Array.isArray(item.value)) continue;
      for (const value of item.value as readonly string[]) if (!isCode(value)) out.push({ conditionId: item.id, field: item.field, value });
    }
  };
  walk(spec.filter);
  return out;
}

/** Replaces typed values with the codes found for them (keyed by `${field}\u0000${typed value, lower case}`). */
export function applyQueryValueCodes(spec: QuerySpec, codes: ReadonlyMap<string, string>): QuerySpec {
  const swap = (group: CustomerFilterGroup): CustomerFilterGroup => ({
    ...group,
    items: group.items.map((item) => {
      if ("items" in item) return swap(item);
      if (!VALUE_OPERATORS.has(item.op) || !Array.isArray(item.value)) return item;
      return { ...item, value: (item.value as readonly string[]).map((value) => codes.get(`${item.field}\u0000${value.toLowerCase()}`) ?? value) };
    }),
  });
  return { ...spec, filter: swap(spec.filter) };
}

/** Ready-made questions (owner brief: preset templates). Each is SQL in the documented subset, parsed like any other. */
export const QUERY_TEMPLATES: readonly Readonly<{ id: string; title: string; description: string; sql: string }>[] = [
  { id: "buyers", title: "Clients who bought", description: "Everyone who has bought, latest purchase first.", sql: "SELECT client_code, name, phone, city, last_purchase_at\nFROM customers\nWHERE segment = 'client'\nORDER BY last_purchase_at DESC" },
  { id: "leads", title: "Leads who have not bought", description: "Leads, most recently seen first.", sql: "SELECT client_code, name, phone, city, first_seen_at\nFROM customers\nWHERE segment = 'lead'\nORDER BY first_seen_at DESC" },
  { id: "not_contacted", title: "Not contacted for 90 days", description: "Nobody has tried to reach them for three months.", sql: "SELECT client_code, name, phone, city, last_attempt_at\nFROM customers\nWHERE last_attempt_at OLDER THAN 90 DAYS AND do_not_call = FALSE\nORDER BY last_attempt_at ASC" },
  { id: "new_30", title: "New in the last 30 days", description: "Clients first seen this month.", sql: "SELECT client_code, name, phone, city, first_source, first_seen_at\nFROM customers\nWHERE first_seen_at WITHIN LAST 30 DAYS\nORDER BY first_seen_at DESC" },
  { id: "follow_ups", title: "Follow-ups due this week", description: "Next follow-up in the coming 7 days.", sql: "SELECT client_code, name, phone, next_follow_up_at\nFROM customers\nWHERE next_follow_up_at WITHIN NEXT 7 DAYS\nORDER BY next_follow_up_at ASC" },
  { id: "do_not_call", title: "Do not call list", description: "Clients who asked not to be called.", sql: "SELECT client_code, name, phone, city\nFROM customers\nWHERE do_not_call = TRUE" },
  { id: "no_email", title: "Buyers without an email", description: "Buyers whose email is missing.", sql: "SELECT client_code, name, phone, city\nFROM customers\nWHERE segment = 'client' AND email IS NULL" },
  { id: "most_contacted", title: "Most contacted clients", description: "The 100 clients with the most interactions.", sql: "SELECT client_code, name, phone, interaction_count\nFROM customers\nORDER BY interaction_count DESC\nLIMIT 100" },
];

export { interpretQueryText, type QueryInterpretation } from "./language";
