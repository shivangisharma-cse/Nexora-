import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./types";

type TableName = keyof Database["public"]["Tables"];
type RowRecord = Record<string, unknown>;

type LocalUser = {
  id: string;
  email: string;
};

type LocalSession = {
  access_token: string;
  refresh_token: string;
  user: LocalUser;
};

type AuthListener = (event: string, session: LocalSession | null) => void;

const SESSION_KEY = "nexora_local_session_v1";
const DB_KEY = "nexora_local_db_v1";

const memoryStorage = new Map<string, string>();
const blobStorage = new Map<string, Blob>();

function readStore(key: string): string | null {
  if (typeof window !== "undefined") {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return memoryStorage.get(key) ?? null;
    }
  }
  return memoryStorage.get(key) ?? null;
}

function writeStore(key: string, value: string | null): void {
  if (typeof window !== "undefined") {
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
      return;
    } catch {
      // Fall through to in-memory storage when localStorage is unavailable.
    }
  }
  if (value === null) memoryStorage.delete(key);
  else memoryStorage.set(key, value);
}

function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function loadDb(): Record<TableName, RowRecord[]> {
  const empty: Record<TableName, RowRecord[]> = {
    subjects: [],
    tasks: [],
    focus_sessions: [],
    study_files: [],
  };
  const raw = readStore(DB_KEY);
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw) as Partial<Record<TableName, RowRecord[]>>;
    return {
      subjects: Array.isArray(parsed.subjects) ? parsed.subjects : [],
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      focus_sessions: Array.isArray(parsed.focus_sessions) ? parsed.focus_sessions : [],
      study_files: Array.isArray(parsed.study_files) ? parsed.study_files : [],
    };
  } catch {
    return empty;
  }
}

function saveDb(db: Record<TableName, RowRecord[]>): void {
  writeStore(DB_KEY, JSON.stringify(db));
}

function loadSession(): LocalSession | null {
  const raw = readStore(SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as LocalSession;
    return parsed?.user?.id ? parsed : null;
  } catch {
    return null;
  }
}

function saveSession(session: LocalSession | null): void {
  writeStore(SESSION_KEY, session ? JSON.stringify(session) : null);
}

function stableUserId(email: string): string {
  const normalized = email.trim().toLowerCase() || "student@nexora.local";
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) {
    hash = (hash * 31 + normalized.charCodeAt(i)) >>> 0;
  }
  return `local-user-${hash.toString(16)}`;
}

function buildRowDefaults(table: TableName, input: RowRecord): RowRecord {
  const now = new Date().toISOString();
  const base: RowRecord = {
    id: typeof input["id"] === "string" && input["id"] ? input["id"] : createId(),
    ...input,
  };

  if (table === "subjects") {
    return {
      color: "coral",
      created_at: now,
      ...base,
    };
  }
  if (table === "tasks") {
    return {
      description: "",
      due_date: null,
      priority: "medium",
      status: "todo",
      subject_id: null,
      created_at: now,
      updated_at: now,
      ...base,
    };
  }
  if (table === "focus_sessions") {
    return {
      completed_at: now,
      ...base,
    };
  }
  return {
    analysis_status: "pending",
    category: "study_material",
    created_at: now,
    detected_due_date: null,
    key_points: [],
    key_questions: [],
    mime_type: "application/pdf",
    notes: "",
    quiz: [],
    semester: "",
    subject_id: null,
    suggested_task_title: null,
    summary: "",
    tags: [],
    task_id: null,
    updated_at: now,
    ...base,
  };
}

type QueryResult<T> = { data: T; error: { message: string } | null };

class LocalQueryBuilder implements PromiseLike<QueryResult<unknown>> {
  private op: "select" | "insert" | "update" | "delete" = "select";
  private payload: RowRecord | RowRecord[] | null = null;
  private filters: Array<{ col: string; val: unknown }> = [];
  private orderBy: { col: string; ascending: boolean; nullsFirst: boolean } | null = null;
  private maxRows: number | null = null;
  private returnMode: "many" | "single" | "maybeSingle" = "many";

  constructor(private readonly table: TableName) {}

  select(_columns?: string): this {
    return this;
  }

  insert(values: RowRecord | RowRecord[]): this {
    this.op = "insert";
    this.payload = values;
    return this;
  }

  update(values: RowRecord): this {
    this.op = "update";
    this.payload = values;
    return this;
  }

  delete(): this {
    this.op = "delete";
    return this;
  }

  eq(col: string, val: unknown): this {
    this.filters.push({ col, val });
    return this;
  }

  order(col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }): this {
    this.orderBy = {
      col,
      ascending: opts?.ascending ?? true,
      nullsFirst: opts?.nullsFirst ?? true,
    };
    return this;
  }

  limit(n: number): this {
    this.maxRows = n;
    return this;
  }

  single(): Promise<QueryResult<unknown>> {
    this.returnMode = "single";
    return this.execute();
  }

  maybeSingle(): Promise<QueryResult<unknown>> {
    this.returnMode = "maybeSingle";
    return this;
  }

  then<TResult1 = QueryResult<unknown>, TResult2 = never>(
    onfulfilled?: ((value: QueryResult<unknown>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private matches(row: RowRecord): boolean {
    return this.filters.every(({ col, val }) => row[col] === val);
  }

  private async execute(): Promise<QueryResult<unknown>> {
    const db = loadDb();
    const rows = db[this.table];
    let resultRows: RowRecord[] = [];

    if (this.op === "select") {
      resultRows = rows.filter((row) => this.matches(row));
    } else if (this.op === "insert") {
      const items = Array.isArray(this.payload) ? this.payload : this.payload ? [this.payload] : [];
      const inserted = items.map((item) => buildRowDefaults(this.table, item));
      db[this.table] = [...rows, ...inserted];
      saveDb(db);
      resultRows = inserted;
    } else if (this.op === "update") {
      const patch = (this.payload && !Array.isArray(this.payload) ? this.payload : {}) as RowRecord;
      const updated: RowRecord[] = [];
      db[this.table] = rows.map((row) => {
        if (!this.matches(row)) return row;
        const nextRow = { ...row, ...patch };
        updated.push(nextRow);
        return nextRow;
      });
      saveDb(db);
      resultRows = updated;
    } else if (this.op === "delete") {
      const deletedIds = new Set<unknown>();
      db[this.table] = rows.filter((row) => {
        const match = this.matches(row);
        if (match) deletedIds.add(row["id"]);
        return !match;
      });
      if (this.table === "subjects" && deletedIds.size > 0) {
        db.tasks = db.tasks.map((task) =>
          deletedIds.has(task["subject_id"]) ? { ...task, subject_id: null } : task,
        );
      }
      saveDb(db);
      return { data: null, error: null };
    }

    if (this.orderBy) {
      const { col, ascending, nullsFirst } = this.orderBy;
      resultRows = [...resultRows].sort((a, b) => {
        const av = a[col];
        const bv = b[col];
        if (av == null && bv == null) return 0;
        if (av == null) return nullsFirst ? -1 : 1;
        if (bv == null) return nullsFirst ? 1 : -1;
        const cmp = String(av).localeCompare(String(bv));
        return ascending ? cmp : -cmp;
      });
    }

    if (this.maxRows !== null) {
      resultRows = resultRows.slice(0, this.maxRows);
    }

    if (this.returnMode === "single") {
      const first = resultRows[0];
      if (!first) return { data: null, error: { message: "Record not found" } };
      return { data: first, error: null };
    }

    if (this.returnMode === "maybeSingle") {
      return { data: resultRows[0] ?? null, error: null };
    }

    return { data: resultRows, error: null };
  }
}

export function createLocalMockSupabaseClient(): SupabaseClient<Database> {
  const listeners = new Set<AuthListener>();

  const notify = (event: string, session: LocalSession | null) => {
    for (const listener of listeners) {
      try {
        listener(event, session);
      } catch (err) {
        console.error("[LocalAuth] listener error", err);
      }
    }
  };

  const makeSession = (email: string): LocalSession => {
    const cleanEmail = email.trim().toLowerCase() || "student@nexora.local";
    return {
      access_token: `local-token-${stableUserId(cleanEmail)}`,
      refresh_token: `local-refresh-${stableUserId(cleanEmail)}`,
      user: {
        id: stableUserId(cleanEmail),
        email: cleanEmail,
      },
    };
  };

  const mock = {
    auth: {
      async getUser() {
        const session = loadSession();
        return { data: { user: session?.user ?? null }, error: null };
      },
      async getSession() {
        const session = loadSession();
        return { data: { session }, error: null };
      },
      onAuthStateChange(callback: AuthListener) {
        listeners.add(callback);
        const session = loadSession();
        queueMicrotask(() => {
          callback("INITIAL_SESSION", session);
        });
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                listeners.delete(callback);
              },
            },
          },
        };
      },
      async signInWithPassword({ email }: { email: string; password: string }) {
        const session = makeSession(email);
        saveSession(session);
        notify("SIGNED_IN", session);
        return { data: { user: session.user, session }, error: null };
      },
      async signUp({ email }: { email: string; password: string }) {
        const session = makeSession(email);
        saveSession(session);
        notify("SIGNED_IN", session);
        return { data: { user: session.user, session }, error: null };
      },
      async setSession(tokens: { access_token?: string; refresh_token?: string }) {
        const email = tokens.access_token?.includes("google")
          ? "google.student@nexora.local"
          : "student@nexora.local";
        const session = loadSession() ?? makeSession(email);
        saveSession(session);
        notify("SIGNED_IN", session);
        return { data: { user: session.user, session }, error: null };
      },
      async signOut() {
        saveSession(null);
        notify("SIGNED_OUT", null);
        return { error: null };
      },
    },
    from(table: TableName) {
      return new LocalQueryBuilder(table);
    },
    storage: {
      from(_bucket: string) {
        return {
          async upload(path: string, file: Blob) {
            blobStorage.set(path, file);
            return { data: { path }, error: null };
          },
          async download(path: string) {
            const blob = blobStorage.get(path) ?? null;
            if (!blob) return { data: null, error: { message: "File not found" } };
            return { data: blob, error: null };
          },
          async remove(paths: string[]) {
            for (const path of paths) blobStorage.delete(path);
            return { data: [], error: null };
          },
        };
      },
    },
  };

  return mock as unknown as SupabaseClient<Database>;
}
