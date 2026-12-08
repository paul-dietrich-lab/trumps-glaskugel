// Nachbau der D1-Schnittstelle ueber das in Node eingebaute SQLite, damit die Tests echtes SQL pruefen.
const { DatabaseSync } = (await import("node:sqlite" as string)) as any;
const fs = (await import("node:fs" as string)) as any;

class Stmt {
  constructor(private db: any, public sql: string, public params: unknown[] = []) {}
  bind(...p: unknown[]) { return new Stmt(this.db, this.sql, p); }
  private s() { return this.db.prepare(this.sql); }
  async first<T>(col?: string): Promise<T | null> {
    const row = this.s().get(...this.params);
    if (!row) return null;
    return (col ? row[col] : { ...row }) as T;
  }
  async all<T>() { return { results: this.s().all(...this.params).map((r: any) => ({ ...r })) as T[], success: true, meta: {} }; }
  async run() {
    const r = this.s().run(...this.params);
    return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  exec() {
    return /^\s*(SELECT|WITH)/i.test(this.sql) ? this.all() : this.run();
  }
}

export function makeD1(): D1Database {
  const db = new DatabaseSync(":memory:");
  db.exec(fs.readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  return {
    prepare: (sql: string) => new Stmt(db, sql),
    batch: async (stmts: Stmt[]) => {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.exec());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  } as unknown as D1Database;
}

export function readFixture(name: string): string {
  return fs.readFileSync(new URL(`../../tests/fixtures/${name}`, import.meta.url), "utf8");
}
