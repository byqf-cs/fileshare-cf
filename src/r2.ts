// R2 storage with the same surface the app used against the Prisma bucket:
// server-side operations go through the R2 binding (env.BUCKET); the one
// thing a binding cannot do — a presigned URL for browser direct upload —
// is signed with SigV4 against the R2 S3 API endpoint.
import { createHash, createHmac } from "node:crypto";
import { env } from "cloudflare:workers";

const REGION = "auto";
const SERVICE = "s3";

const sha256hex = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const hmac = (key: Uint8Array | string, data: string) => createHmac("sha256", key).update(data).digest();

function signingKey(secret: string, date: string): Uint8Array {
  const kDate = hmac("AWS4" + secret, date);
  const kRegion = hmac(kDate, REGION);
  const kService = hmac(kRegion, SERVICE);
  return hmac(kService, "aws4_request");
}

function amzDates(now = new Date()) {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, date: iso.slice(0, 8) };
}

function bucket(): any {
  return (env as any).BUCKET;
}

function objectUrl(key: string): string {
  const e = env as any;
  return `https://${e.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${e.R2_BUCKET_NAME}/${encodeURIComponent(key)}`;
}

export const s3 = {
  presignPut(key: string, contentType = "application/octet-stream", expiresInSec = 3600): string {
    const e = env as any;
    const { amzDate, date } = amzDates();
    const credential = `${e.R2_ACCESS_KEY_ID}/${date}/${REGION}/${SERVICE}/aws4_request`;
    const params = new URLSearchParams({
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
      "X-Amz-Credential": credential,
      "X-Amz-Date": amzDate,
      "X-Amz-Expires": String(expiresInSec),
      "X-Amz-SignedHeaders": "content-type;host",
    });
    const url = new URL(objectUrl(key));
    const canonicalQuery = [...params.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join("&");
    const canonicalRequest = ["PUT", url.pathname, canonicalQuery, `content-type:${contentType}\nhost:${url.host}\n`, "content-type;host", "UNSIGNED-PAYLOAD"].join("\n");
    const stringToSign = ["AWS4-HMAC-SHA256", amzDate, `${date}/${REGION}/${SERVICE}/aws4_request`, sha256hex(canonicalRequest)].join("\n");
    const signature = createHmac("sha256", signingKey(e.R2_SECRET_ACCESS_KEY, date)).update(stringToSign).digest("hex");
    return `${objectUrl(key)}?${canonicalQuery}&X-Amz-Signature=${signature}`;
  },

  async head(key: string): Promise<{ size: number; type: string } | null> {
    const obj = await bucket().head(key);
    if (!obj) return null;
    return { size: obj.size, type: obj.httpMetadata?.contentType ?? "application/octet-stream" };
  },

  async putStream(key: string, body: ReadableStream | Uint8Array, contentLength: number, contentType: string): Promise<void> {
    let payload: any = body;
    const isStream = body && typeof body === "object" && "pipeThrough" in Object(body);
    if (isStream && contentLength > 0 && contentLength <= 200 * 1024 * 1024) {
      payload = new Uint8Array(await new Response(body as any).arrayBuffer());
    }
    await bucket().put(key, payload, { httpMetadata: { contentType } });
  },

  async get(key: string, range?: string | null): Promise<Response> {
    const b = bucket();
    let rangeOpt: any;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m) {
        if (m[1] === "" && m[2] !== "") rangeOpt = { suffix: Number(m[2]) };
        else {
          const offset = Number(m[1]);
          rangeOpt = m[2] === "" ? { offset } : { offset, length: Number(m[2]) - offset + 1 };
        }
      }
    }
    const obj = rangeOpt ? await b.get(key, { range: rangeOpt }) : await b.get(key);
    if (!obj) throw new Error("bucket GET failed: 404");
    const type = obj.httpMetadata?.contentType ?? "application/octet-stream";
    if (rangeOpt && obj.range) {
      const off = (obj.range as any).offset ?? 0;
      const len = (obj.range as any).length ?? obj.size;
      return new Response(obj.body, {
        status: 206,
        headers: {
          "content-type": type,
          "content-length": String(len),
          "content-range": `bytes ${off}-${off + len - 1}/${obj.size}`,
          "accept-ranges": "bytes",
        },
      });
    }
    return new Response(obj.body, {
      status: 200,
      headers: { "content-type": type, "content-length": String(obj.size), "accept-ranges": "bytes" },
    });
  },

  async delete(key: string): Promise<void> {
    await bucket().delete(key).catch(() => undefined);
  },
};
