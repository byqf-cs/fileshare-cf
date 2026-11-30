// Minimal SMTP client on Cloudflare Workers sockets (implicit TLS on 465,
// STARTTLS on 587), AUTH LOGIN. Same behavior as the Node version it
// replaces; only the transport changed (node:net/tls -> cloudflare:sockets).
import { connect } from "cloudflare:sockets";

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean; // true = implicit TLS (465), false = plain + STARTTLS (587)
  user: string;
  pass: string;
}

class Conn {
  private buf = "";
  private lines: string[] = [];
  private waiters: ((line: string) => void)[] = [];
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private writer: WritableStreamDefaultWriter<Uint8Array>;
  constructor(private sock: any) {
    this.reader = sock.readable.getReader();
    this.writer = sock.writable.getWriter();
    this.pump();
  }
  private async pump() {
    const dec = new TextDecoder();
    try {
      for (;;) {
        const { done, value } = await this.reader.read();
        if (done) break;
        this.feed(dec.decode(value, { stream: true }));
      }
    } catch {}
    // Connection closed: unblock any pending reply so callers fail fast.
    for (const w of this.waiters.splice(0)) w("");
  }
  private feed(chunk: string) {
    this.buf += chunk;
    let idx;
    while ((idx = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, idx).replace(/\r$/, "");
      this.buf = this.buf.slice(idx + 1);
      const w = this.waiters.shift();
      if (w) w(line);
      else this.lines.push(line);
    }
  }
  private line(): Promise<string> {
    if (this.lines.length > 0) return Promise.resolve(this.lines.shift()!);
    return new Promise((res) => this.waiters.push(res));
  }
  async reply(): Promise<{ code: number; text: string }> {
    let text = "";
    for (;;) {
      const line = await this.line();
      text += line + "\n";
      const m = /^(\d{3})([ -])/.exec(line);
      if (m && m[2] === " ") return { code: Number(m[1]), text };
      if (!m) return { code: 0, text };
    }
  }
  async send(data: string) {
    await this.writer.write(new TextEncoder().encode(data + "\r\n"));
  }
  async cmd(data: string, expect: number[]): Promise<{ code: number; text: string }> {
    await this.send(data);
    const r = await this.reply();
    if (!expect.includes(r.code)) throw new Error(`SMTP 命令失败（${data.split(" ")[0]}）：${r.code} ${r.text.trim().slice(0, 160)}`);
    return r;
  }
  close() {
    try { this.sock.close(); } catch {}
  }
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

async function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let t: any;
  const timeout = new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Error(what)), ms); });
  try { return await Promise.race([p, timeout]); } finally { clearTimeout(t); }
}

export async function sendMail(cfg: SmtpConfig, to: string, subject: string, text: string): Promise<void> {
  await withTimeout(sendMailInner(cfg, to, subject, text), 30000, "邮件发送超时");
}

async function sendMailInner(cfg: SmtpConfig, to: string, subject: string, text: string): Promise<void> {
  let sock: any = connect(
    { hostname: cfg.host, port: cfg.port },
    { secureTransport: cfg.secure ? "on" : "off", allowHalfOpen: false },
  );
  await sock.opened;
  let conn = new Conn(sock);
  const greeting = await conn.reply();
  if (greeting.code !== 220) throw new Error(`邮件服务器拒绝连接：${greeting.code}`);
  let ehlo = await conn.cmd("EHLO fileshare.local", [250]);
  if (!cfg.secure && /STARTTLS/i.test(ehlo.text)) {
    await conn.cmd("STARTTLS", [220]);
    sock = sock.startTls();
    await sock.opened;
    conn = new Conn(sock);
    ehlo = await conn.cmd("EHLO fileshare.local", [250]);
  }
  await conn.cmd("AUTH LOGIN", [334]);
  await conn.cmd(b64(cfg.user), [334]);
  await conn.cmd(b64(cfg.pass), [235]);
  await conn.cmd(`MAIL FROM:<${cfg.user}>`, [250]);
  await conn.cmd(`RCPT TO:<${to}>`, [250, 251]);
  await conn.cmd("DATA", [354]);
  const subject64 = b64(subject);
  const body = text.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
  await conn.send(
    `From: <${cfg.user}>\r\nTo: <${to}>\r\nSubject: =?UTF-8?B?${subject64}?=\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${body}\r\n.`,
  );
  const done = await conn.reply();
  if (done.code !== 250) throw new Error(`邮件发送失败：${done.code} ${done.text.trim().slice(0, 160)}`);
  try { await conn.send("QUIT"); } catch {}
  conn.close();
}
