// Japanese mutual fund NAV (基準価額) from Monex's public fund pages,
// looked up by 協会コード (the 8-character code the Investment Trusts
// Association assigns to every fund).
//
// Monex's pages say their data is for the reader's own use only. This
// source is off unless the server owner turns it on (see README).

const BASE_URL = "https://fund.monex.co.jp/detail/";
const USER_AGENT = "yf-mcp (+https://github.com/ryya04/yf-mcp)";
const CODE_RE = /^[0-9A-Z]{8}$/;

export function normalizeCode(code) {
  const c = String(code ?? "").trim().toUpperCase();
  if (!CODE_RE.test(c)) {
    throw new Error(`Not a 協会コード: "${code}". It is 8 letters or digits, e.g. 0331418A.`);
  }
  return c;
}

function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

// HTML to plain text, NFKC-normalised so full-width digits, colons and
// brackets become ASCII. Matching on text rather than markup keeps the
// parser working through cosmetic HTML changes.
export function htmlToText(html) {
  const text = html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(text).normalize("NFKC").replace(/\s+/g, " ").trim();
}

const toNumber = (s) => Number(s.replace(/,/g, ""));

export function parseMonexPage(html) {
  const text = htmlToText(html);
  const m = text.match(
    /基準価額\s*([\d,]+(?:\.\d+)?)\s*円\s*\(\s*基準日\s*:\s*(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日\s*\)/,
  );
  if (!m) return null;
  const [, nav, y, mo, d] = m;

  const after = text.slice(m.index + m[0].length, m.index + m[0].length + 200);
  const ch = after.match(/^\s*前日比\s*:\s*([+\-\u2212]?[\d,]+)\s*円\s*\(\s*([+\-\u2212]?[\d.]+)\s*%\s*\)/);

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  let name = null;
  if (titleMatch) {
    name = decodeEntities(titleMatch[1]).normalize("NFKC").replace(/\s+/g, " ").trim()
      .replace(/^投資信託\s*/, "")
      .replace(/\s*[/|]\s*マネックス証券.*$/, "")
      .trim() || null;
  }

  const navNum = toNumber(nav);
  return {
    name,
    nav: navNum,
    navPerUnit: navNum / 10000,
    currency: "JPY",
    date: `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`,
    change: ch ? toNumber(ch[1].replace("\u2212", "-")) : null,
    changePercent: ch ? Number(ch[2].replace("\u2212", "-")) : null,
  };
}

function decodeBody(buf, contentType) {
  const fromHeader = /charset=([\w-]+)/i.exec(contentType ?? "")?.[1];
  const head = new TextDecoder("latin1").decode(buf.slice(0, 2048));
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1];
  const charset = (fromHeader ?? fromMeta ?? "utf-8").toLowerCase();
  try {
    return new TextDecoder(charset).decode(buf);
  } catch {
    return new TextDecoder("utf-8").decode(buf);
  }
}

export async function fetchMonexNav(code, { fetch = globalThis.fetch, timeoutMs = 10000 } = {}) {
  const c = normalizeCode(code);
  const url = BASE_URL + c;
  let res;
  try {
    res = await fetch(url, {
      headers: { "user-agent": USER_AGENT, accept: "text/html" },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new Error(`Couldn't reach Monex for ${c}: ${e?.message ?? e}`);
  }
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? `Monex has no page for ${c}. Monex may not sell this fund.`
        : `Monex answered HTTP ${res.status} for ${c}.`,
    );
  }
  const html = decodeBody(new Uint8Array(await res.arrayBuffer()), res.headers.get("content-type"));
  const parsed = parseMonexPage(html);
  if (!parsed) {
    throw new Error(
      `No 基準価額 found on Monex's page for ${c}. Monex may not sell this fund, or the page layout changed.`,
    );
  }
  return { code: c, ...parsed, source: "monex", url };
}
