/**
 * Compatibility shim — routes that import createServerSupabase() now get
 * the local SQLite client instead.
 */
export { createDb as createServerSupabase } from "./db";
export type { DbClient as ServerSupabase } from "./db";
