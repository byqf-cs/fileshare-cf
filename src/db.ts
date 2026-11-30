// Minimal D1 data layer that mirrors the small Prisma-Composer ORM surface
// the app uses: Model.select(...).orderBy(fn).limit(n).all(),
// Model.where({...}).first()/.update({...})/.delete(), Model.create({...}).
// Dates are stored as epoch milliseconds and surfaced as Date objects,
// booleans as 0/1, matching the row types in index.ts.
import { env } from "cloudflare:workers";

type ColType = "int" | "real" | "text" | "date" | "bool";
interface Col { type: ColType; def?: unknown; auto?: boolean }

const TABLES: Record<string, Record<string, Col>> = {
  Share: {
    id: { type: "int", auto: true },
    token: { type: "text" }, filename: { type: "text" }, mime: { type: "text" },
    size: { type: "int" }, passwordHash: { type: "text" }, password: { type: "text" },
    owner: { type: "text" }, downloads: { type: "int", def: 0 }, maxDownloads: { type: "int" },
    expiresAt: { type: "date" }, createdAt: { type: "date", def: "now" },
  },
  SiteConfig: { key: { type: "text" }, value: { type: "text" } },
  AppUser: {
    id: { type: "int", auto: true },
    username: { type: "text" }, password: { type: "text" }, email: { type: "text" },
    role: { type: "text", def: "member" }, status: { type: "text", def: "pending" },
    quotaMB: { type: "int", def: 500 }, maxFileMB: { type: "int", def: 100 },
    allowedTypes: { type: "text", def: "" }, fetchAccess: { type: "text", def: "none" },
    createdAt: { type: "date", def: "now" },
  },
  GuestMessage: {
    id: { type: "int", auto: true },
    name: { type: "text" }, content: { type: "text" }, createdAt: { type: "date", def: "now" },
  },
  VerifyCode: {
    id: { type: "int", auto: true },
    email: { type: "text" }, purpose: { type: "text" }, codeHash: { type: "text" },
    expiresAt: { type: "date" }, createdAt: { type: "date", def: "now" },
  },
  EventLog: {
    id: { type: "int", auto: true },
    actor: { type: "text", def: "" }, type: { type: "text" },
    detail: { type: "text", def: "" }, ip: { type: "text", def: "" },
    createdAt: { type: "date", def: "now" },
  },
  WatchUrl: {
    id: { type: "int", auto: true },
    url: { type: "text" }, name: { type: "text", def: "" }, remark: { type: "text", def: "" },
    owner: { type: "text" }, slug: { type: "text" }, shareToken: { type: "text" },
    mode: { type: "text", def: "manual" }, saveMode: { type: "text", def: "overwrite" },
    retryEveryMin: { type: "int" }, retryForHours: { type: "real" },
    retryStartedAt: { type: "date" }, intervalMin: { type: "int" }, dailyTime: { type: "text" },
    enabled: { type: "bool", def: true }, lastFetchedAt: { type: "date" }, lastStatus: { type: "text" },
    createdAt: { type: "date", def: "now" },
  },
};

function d1(): any {
  return (env as any).DB;
}

function toDb(col: Col, v: any): any {
  if (v === null || v === undefined) return null;
  switch (col.type) {
    case "date": return v instanceof Date ? v.getTime() : new Date(v).getTime();
    case "bool": return v ? 1 : 0;
    case "int": case "real": return Number(v);
    default: return String(v);
  }
}

function fromDb(col: Col, v: any): any {
  if (v === null || v === undefined) return null;
  switch (col.type) {
    case "date": return new Date(Number(v));
    case "bool": return Number(v) !== 0;
    case "int": case "real": return Number(v);
    default: return String(v);
  }
}

function mapRow(table: string, row: any): any {
  const spec = TABLES[table]!;
  const out: any = {};
  for (const k of Object.keys(row)) {
    const col = spec[k];
    out[k] = col ? fromDb(col, row[k]) : row[k];
  }
  return out;
}

class Query {
  private order: { field: string; dir: string } | null = null;
  private lim: number | null = null;
  constructor(private table: string, private cols: string[]) {}
  orderBy(fn: (x: any) => any): this {
    const proxy = new Proxy({}, {
      get: (_t, prop: string) => ({
        desc: () => ({ __field: prop, __dir: "DESC" }),
        asc: () => ({ __field: prop, __dir: "ASC" }),
      }),
    });
    const r = fn(proxy);
    if (r && r.__field) this.order = { field: r.__field, dir: r.__dir };
    return this;
  }
  limit(n: number): this {
    this.lim = n;
    return this;
  }
  async all(): Promise<any[]> {
    const colsSql = this.cols.length ? this.cols.map((c) => `"${c}"`).join(", ") : "*";
    let sql = `SELECT ${colsSql} FROM "${this.table}"`;
    if (this.order) sql += ` ORDER BY "${this.order.field}" ${this.order.dir}`;
    if (this.lim != null) sql += ` LIMIT ${Math.max(0, Math.floor(this.lim))}`;
    const res = await d1().prepare(sql).all();
    return (res.results ?? []).map((r: any) => mapRow(this.table, r));
  }
}

class Where {
  constructor(private table: string, private cond: Record<string, any>) {}
  private condSql(): { sql: string; vals: any[] } {
    const spec = TABLES[this.table]!;
    const keys = Object.keys(this.cond);
    return {
      sql: keys.map((k) => `"${k}" = ?`).join(" AND "),
      vals: keys.map((k) => toDb(spec[k]!, this.cond[k])),
    };
  }
  async first(): Promise<any | null> {
    const { sql, vals } = this.condSql();
    const row = await d1().prepare(`SELECT * FROM "${this.table}" WHERE ${sql} LIMIT 1`).bind(...vals).first();
    return row ? mapRow(this.table, row) : null;
  }
  async update(patch: Record<string, any>): Promise<void> {
    const spec = TABLES[this.table]!;
    const keys = Object.keys(patch);
    if (!keys.length) return;
    const { sql, vals } = this.condSql();
    const setSql = keys.map((k) => `"${k}" = ?`).join(", ");
    const setVals = keys.map((k) => toDb(spec[k]!, patch[k]));
    await d1().prepare(`UPDATE "${this.table}" SET ${setSql} WHERE ${sql}`).bind(...setVals, ...vals).run();
  }
  async delete(): Promise<void> {
    const { sql, vals } = this.condSql();
    await d1().prepare(`DELETE FROM "${this.table}" WHERE ${sql}`).bind(...vals).run();
  }
}

function model(table: string) {
  return {
    select: (...cols: string[]) => new Query(table, cols),
    where: (cond: Record<string, any>) => new Where(table, cond),
    create: async (obj: Record<string, any>): Promise<any> => {
      const spec = TABLES[table]!;
      const row: Record<string, any> = {};
      for (const [k, col] of Object.entries(spec)) {
        if (col.auto) continue;
        if (obj[k] !== undefined) row[k] = obj[k];
        else if (col.type === "date" && col.def === "now") row[k] = new Date();
        else if (col.def !== undefined) row[k] = col.def;
        else row[k] = null;
      }
      const keys = Object.keys(row);
      const sql = `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`;
      const vals = keys.map((k) => toDb(spec[k]!, row[k]));
      const res = await d1().prepare(sql).bind(...vals).run();
      return mapRow(table, { ...row, id: res?.meta?.last_row_id });
    },
  };
}

export const db = {
  orm: {
    public: {
      Share: model("Share"),
      SiteConfig: model("SiteConfig"),
      AppUser: model("AppUser"),
      GuestMessage: model("GuestMessage"),
      VerifyCode: model("VerifyCode"),
      EventLog: model("EventLog"),
      WatchUrl: model("WatchUrl"),
    },
  },
};
