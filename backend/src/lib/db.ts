/**
 * SQLite database layer — drop-in replacement for the Supabase client.
 *
 * Exposes a subset of the Supabase query-builder API that the routes use:
 *   db.from(table).select(...).eq(...).single()
 *   db.from(table).insert({...}).select().single()
 *   db.from(table).update({...}).eq(...).select().single()
 *   db.from(table).delete().eq(...)
 *   db.from(table).upsert({...}, {onConflict})
 *
 * JSONB columns are stored as JSON text; this layer serialises/deserialises
 * them automatically for the columns listed in JSONB_COLUMNS.
 */

import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import crypto from "crypto";

// ---------------------------------------------------------------------------
// Database initialisation
// ---------------------------------------------------------------------------

const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, "mike.db");

let _db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!_db) {
    _db = new Database(DB_PATH);
    _db.pragma("journal_mode = WAL");
    _db.pragma("foreign_keys = ON");
    initSchema(_db);
  }
  return _db;
}

// ---------------------------------------------------------------------------
// Schema bootstrap
// ---------------------------------------------------------------------------

function initSchema(db: Database.Database): void {
  const candidates = [
    path.join(__dirname, "schema.sql"),             // tsx (src/lib/)
    path.join(__dirname, "..", "lib", "schema.sql"),// compiled dist/lib/
    path.join(process.cwd(), "src", "lib", "schema.sql"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const sql = fs.readFileSync(candidate, "utf8");
      db.exec(sql);
      return;
    }
  }
  console.warn("[db] schema.sql not found — database tables will not be created automatically");
}

// ---------------------------------------------------------------------------
// JSONB column registry — columns that should be auto-serialised
// ---------------------------------------------------------------------------

const JSONB_COLUMNS: Record<string, Set<string>> = {
  projects: new Set(["shared_with"]),
  chat_messages: new Set(["content", "files", "annotations"]),
  tabular_reviews: new Set(["columns_config", "shared_with"]),
  tabular_cells: new Set(["citations"]),
  tabular_review_chat_messages: new Set(["content", "annotations"]),
  workflows: new Set(["columns_config"]),
  documents: new Set(["structure_tree"]),
};

function isJsonbColumn(table: string, col: string): boolean {
  return JSONB_COLUMNS[table]?.has(col) ?? false;
}

function serialiseRow(table: string, obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (isJsonbColumn(table, k) && v !== null && v !== undefined) {
      out[k] = typeof v === "string" ? v : JSON.stringify(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function deserialiseRow(table: string, row: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!row) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (isJsonbColumn(table, k) && typeof v === "string") {
      try {
        out[k] = JSON.parse(v);
      } catch {
        out[k] = v;
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}

function deserialiseRows(table: string, rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((r) => deserialiseRow(table, r) as Record<string, unknown>);
}

// ---------------------------------------------------------------------------
// Query builder result type
// ---------------------------------------------------------------------------

type QueryResult<T = Record<string, unknown>> = {
  data: T | null;
  error: Error | null;
  count?: number | null;
};

// ---------------------------------------------------------------------------
// Column projection
// ---------------------------------------------------------------------------

function buildSelectCols(select: string): string {
  if (!select || select === "*") return "*";
  // Handle "id" or "field1, field2" — just pass through after stripping options
  // Remove supabase-specific options like { count: "exact", head: true }
  return select.split(",").map((s) => s.trim().split(" ")[0]).join(", ");
}

// ---------------------------------------------------------------------------
// Query builder
// ---------------------------------------------------------------------------

type OrderOpt = { ascending?: boolean };
type UpsertOpt = { onConflict?: string; ignoreDuplicates?: boolean };
type SelectOpt = { count?: "exact"; head?: boolean };

class QueryBuilder {
  private _table: string;
  private _operation: "select" | "insert" | "update" | "delete" | "upsert" = "select";
  private _selectCols: string = "*";
  private _conditions: { col: string; op: string; val: unknown }[] = [];
  private _data: Record<string, unknown> | null = null;
  private _upsertOpt: UpsertOpt | null = null;
  private _orderCol: string | null = null;
  private _orderAsc: boolean = true;
  private _limit: number | null = null;
  private _returnSelect: string | null = null;
  private _countOnly: boolean = false;
  private _inValues: unknown[] | null = null;
  private _inCol: string | null = null;
  private _notConditions: { col: string; op: string; val: unknown }[] = [];

  constructor(table: string) {
    this._table = table;
  }

  select(cols: string = "*", opt?: SelectOpt): this {
    this._operation = "select";
    this._selectCols = cols;
    this._countOnly = opt?.head ?? false;
    return this;
  }

  insert(data: Record<string, unknown>): this {
    this._operation = "insert";
    this._data = serialiseRow(this._table, data);
    return this;
  }

  update(data: Record<string, unknown>): this {
    this._operation = "update";
    this._data = serialiseRow(this._table, data);
    return this;
  }

  delete(): this {
    this._operation = "delete";
    return this;
  }

  upsert(data: Record<string, unknown>, opt?: UpsertOpt): this {
    this._operation = "upsert";
    this._data = serialiseRow(this._table, data);
    this._upsertOpt = opt ?? null;
    return this;
  }

  eq(col: string, val: unknown): this {
    this._conditions.push({ col, op: "=", val });
    return this;
  }

  neq(col: string, val: unknown): this {
    this._conditions.push({ col, op: "!=", val });
    return this;
  }

  is(col: string, val: unknown): this {
    // val is null in the Supabase API meaning IS NULL
    this._conditions.push({ col, op: val === null ? "IS NULL" : "IS NOT NULL", val: null });
    return this;
  }

  in(col: string, vals: unknown[]): this {
    this._inCol = col;
    this._inValues = vals;
    return this;
  }

  contains(col: string, vals: unknown[]): this {
    // For JSONB array columns: check if the JSON text contains all values
    // We implement a JSON-contains check per value
    for (const v of vals) {
      this._conditions.push({ col, op: "json_contains", val: v });
    }
    return this;
  }

  not(col: string, op: string, val: unknown): this {
    if (op === "is" && val === null) {
      this._notConditions.push({ col, op: "IS NOT NULL", val: null });
    } else {
      this._notConditions.push({ col, op: `NOT ${op}`, val });
    }
    return this;
  }

  order(col: string, opt?: OrderOpt): this {
    this._orderCol = col;
    this._orderAsc = opt?.ascending !== false;
    return this;
  }

  limit(n: number): this {
    this._limit = n;
    return this;
  }

  // After insert/update, chain select to return the row
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  returnSelect(cols: string = "*"): this {
    this._returnSelect = cols;
    return this;
  }

  // Execute and return one row (throws if not found)
  async single(): Promise<QueryResult> {
    const result = await this._execute();
    if (result.error) return { data: null, error: result.error };
    const rows = result.data as Record<string, unknown>[] | null;
    if (!rows || rows.length === 0) {
      return { data: null, error: new Error("No rows returned") };
    }
    return { data: rows[0], error: null };
  }

  // Execute and return one row or null (no error if not found)
  async maybeSingle(): Promise<QueryResult> {
    const result = await this._execute();
    if (result.error) return { data: null, error: result.error };
    const rows = result.data as Record<string, unknown>[] | null;
    if (!rows || rows.length === 0) return { data: null, error: null };
    return { data: rows[0], error: null };
  }

  // Execute and return array result
  then(resolve: (value: QueryResult<Record<string, unknown>[]>) => void, reject?: (reason: unknown) => void): void {
    this._execute().then(
      (r) => resolve(r as QueryResult<Record<string, unknown>[]>),
      reject,
    );
  }

  // Allow awaiting the builder directly
  async execute(): Promise<QueryResult<Record<string, unknown>[]>> {
    return this._execute() as Promise<QueryResult<Record<string, unknown>[]>>;
  }

  private _buildWhere(): { clause: string; params: unknown[] } {
    const parts: string[] = [];
    const params: unknown[] = [];

    for (const c of this._conditions) {
      if (c.op === "IS NULL" || c.op === "IS NOT NULL") {
        parts.push(`"${c.col}" ${c.op}`);
      } else if (c.op === "json_contains") {
        // Check if JSON array column contains a value
        // SQLite: use json_each to check
        parts.push(`EXISTS (SELECT 1 FROM json_each("${c.col}") WHERE value = ?)`);
        params.push(c.val);
      } else {
        parts.push(`"${c.col}" ${c.op} ?`);
        params.push(c.val);
      }
    }

    for (const c of this._notConditions) {
      if (c.op === "IS NOT NULL") {
        parts.push(`"${c.col}" IS NOT NULL`);
      } else {
        parts.push(`"${c.col}" ${c.op} ?`);
        params.push(c.val);
      }
    }

    if (this._inCol && this._inValues && this._inValues.length > 0) {
      const placeholders = this._inValues.map(() => "?").join(", ");
      parts.push(`"${this._inCol}" IN (${placeholders})`);
      params.push(...this._inValues);
    } else if (this._inCol && this._inValues && this._inValues.length === 0) {
      // IN () is invalid SQL; return nothing
      parts.push("1 = 0");
    }

    return {
      clause: parts.length ? `WHERE ${parts.join(" AND ")}` : "",
      params,
    };
  }

  private async _execute(): Promise<QueryResult> {
    const db = getDb();
    try {
      switch (this._operation) {
        case "select": {
          const cols = this._countOnly
            ? "COUNT(*) as __count"
            : buildSelectCols(this._selectCols);
          const { clause, params } = this._buildWhere();
          let sql = `SELECT ${cols} FROM "${this._table}" ${clause}`;
          if (this._orderCol) {
            sql += ` ORDER BY "${this._orderCol}" ${this._orderAsc ? "ASC" : "DESC"}`;
          }
          if (this._limit !== null) {
            sql += ` LIMIT ${this._limit}`;
          }

          if (this._countOnly) {
            const row = db.prepare(sql).get(...params) as { __count: number } | undefined;
            return { data: [] as Record<string, unknown>[], error: null, count: row?.__count ?? 0 };
          }

          const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
          return { data: deserialiseRows(this._table, rows), error: null };
        }

        case "insert": {
          if (!this._data) throw new Error("No data for insert");
          // Auto-assign id and timestamps if not provided
          const row = { ...this._data };
          if (!row.id) row.id = crypto.randomUUID();
          if (!row.created_at) row.created_at = new Date().toISOString();
          if (!row.updated_at && "updated_at" in this._data === false) {
            // only set updated_at if the table likely has it (we'll skip silently if not)
          }
          const cols = Object.keys(row);
          const placeholders = cols.map(() => "?").join(", ");
          const sql = `INSERT INTO "${this._table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${placeholders})`;
          db.prepare(sql).run(...Object.values(row));
          // Return the inserted row
          const inserted = db.prepare(`SELECT * FROM "${this._table}" WHERE id = ?`).get(row.id) as Record<string, unknown> | undefined;
          return { data: inserted ? [deserialiseRow(this._table, inserted) as Record<string, unknown>] : [], error: null };
        }

        case "update": {
          if (!this._data) throw new Error("No data for update");
          const { clause, params } = this._buildWhere();
          const setCols = Object.keys(this._data).map((c) => `"${c}" = ?`).join(", ");
          const sql = `UPDATE "${this._table}" SET ${setCols} ${clause}`;
          db.prepare(sql).run(...Object.values(this._data), ...params);
          // Return updated rows
          const { clause: wc2, params: wp2 } = this._buildWhere();
          const rows = db.prepare(`SELECT * FROM "${this._table}" ${wc2}`).all(...wp2) as Record<string, unknown>[];
          return { data: deserialiseRows(this._table, rows), error: null };
        }

        case "delete": {
          const { clause, params } = this._buildWhere();
          const sql = `DELETE FROM "${this._table}" ${clause}`;
          db.prepare(sql).run(...params);
          return { data: [], error: null };
        }

        case "upsert": {
          if (!this._data) throw new Error("No data for upsert");
          const row = { ...this._data };
          if (!row.id) row.id = crypto.randomUUID();
          if (!row.created_at) row.created_at = new Date().toISOString();
          const cols = Object.keys(row);
          const placeholders = cols.map(() => "?").join(", ");
          const onConflict = this._upsertOpt?.onConflict;
          const ignoreDuplicates = this._upsertOpt?.ignoreDuplicates ?? false;

          let sql: string;
          if (ignoreDuplicates) {
            sql = `INSERT OR IGNORE INTO "${this._table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${placeholders})`;
          } else if (onConflict) {
            const conflictCols = onConflict.split(",").map((c) => `"${c.trim()}"`).join(", ");
            const updateCols = cols
              .filter((c) => !onConflict.split(",").map((x) => x.trim()).includes(c))
              .map((c) => `"${c}" = excluded."${c}"`)
              .join(", ");
            sql = updateCols
              ? `INSERT INTO "${this._table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${placeholders}) ON CONFLICT (${conflictCols}) DO UPDATE SET ${updateCols}`
              : `INSERT OR IGNORE INTO "${this._table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${placeholders})`;
          } else {
            sql = `INSERT OR REPLACE INTO "${this._table}" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${placeholders})`;
          }

          db.prepare(sql).run(...Object.values(row));
          const inserted = db.prepare(`SELECT * FROM "${this._table}" WHERE id = ?`).get(row.id) as Record<string, unknown> | undefined;
          return { data: inserted ? [deserialiseRow(this._table, inserted) as Record<string, unknown>] : [], error: null };
        }

        default:
          throw new Error(`Unknown operation: ${this._operation}`);
      }
    } catch (err) {
      return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
    }
  }
}

// ---------------------------------------------------------------------------
// Public factory — mirrors createServerSupabase() return type shape
// ---------------------------------------------------------------------------

export function createDb() {
  return {
    from(table: string) {
      return new QueryBuilder(table);
    },
    /** Local auth admin helpers */
    auth: {
      admin: {
        /** List all users (replaces Supabase auth.admin.listUsers) */
        async listUsers(_opt?: { perPage?: number }): Promise<{
          data: { users: { id: string; email: string }[] } | null;
          error: Error | null;
        }> {
          try {
            const db = getDb();
            const users = db.prepare(`SELECT id, email FROM "users"`).all() as { id: string; email: string }[];
            return { data: { users }, error: null };
          } catch (err) {
            return { data: null, error: err instanceof Error ? err : new Error(String(err)) };
          }
        },

        async deleteUser(userId: string): Promise<{ error: Error | null }> {
          try {
            const db = getDb();
            // Cascade: delete user data then the user row
            db.prepare(`DELETE FROM "user_api_keys" WHERE user_id = ?`).run(userId);
            db.prepare(`DELETE FROM "user_profiles" WHERE user_id = ?`).run(userId);
            // Chats, projects, documents, etc. have ON DELETE CASCADE or we clean up manually
            db.prepare(`DELETE FROM "chats" WHERE user_id = ?`).run(userId);
            db.prepare(`DELETE FROM "projects" WHERE user_id = ?`).run(userId);
            db.prepare(`DELETE FROM "documents" WHERE user_id = ?`).run(userId);
            db.prepare(`DELETE FROM "tabular_reviews" WHERE user_id = ?`).run(userId);
            db.prepare(`DELETE FROM "workflows" WHERE user_id = ?`).run(userId);
            db.prepare(`DELETE FROM "users" WHERE id = ?`).run(userId);
            return { error: null };
          } catch (err) {
            return { error: err instanceof Error ? err : new Error(String(err)) };
          }
        },
      },
    },
  };
}

export type DbClient = ReturnType<typeof createDb>;
