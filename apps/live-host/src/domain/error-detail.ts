/**
 * One log line that says WHY an outbound call failed. Node's fetch reports every
 * network failure as "fetch failed" and keeps the reason (a DNS miss, a refused
 * connection, an untrusted certificate) in `cause`; git puts it in the last
 * "fatal:" line of its stderr, after the command line an execFile error starts
 * with. Logging only the first line hid both, so a corporate network that needed a
 * proxy or an internal CA showed up as "invalid bearer token" or "fetch failed".
 *
 * Pure: it reads the error, nothing else. The hint names the setting that fixes
 * the two failures a corporate network typically causes.
 */

const TLS_CODES = new Set([
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "CERT_UNTRUSTED",
  "CERT_SIGNATURE_FAILURE",
]);
const TLS_TEXT =
  /SSL certificate problem|server certificate verification failed|certificate signer not trusted|self[- ]signed certificate|unable to get local issuer certificate/i;

const NETWORK_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);
const NETWORK_TEXT =
  /Could not resolve (host|proxy)|Failed to connect to|Connection timed out|Connection refused|Proxy CONNECT aborted|Received HTTP code \d+ from proxy/i;

export const TLS_HINT =
  "the server's certificate is not trusted: add the issuing CA with NODE_EXTRA_CA_CERTS (Node and git both use it)";
export const NETWORK_HINT =
  "the host is unreachable: behind an egress proxy, set HTTPS_PROXY (and NO_PROXY for internal hosts)";

/** "message (cause; cause) [hint]": the error, its cause chain, and the setting that likely fixes it */
export function describeError(e: unknown): string {
  const parts: string[] = [];
  const codes: string[] = [];
  let text = "";
  let current: unknown = e;
  for (let depth = 0; depth < 5 && current !== undefined && current !== null; depth++) {
    const message = messageOf(current);
    text += `\n${message}`;
    const code = codeOf(current);
    if (code) codes.push(code);
    // a cause's code ("UNABLE_TO_GET_ISSUER_CERT_LOCALLY") is often the clearer half;
    // the error's own code is an application code the caller logs elsewhere
    const piece = depth > 0 && code && !message.includes(code) ? `${code}: ${message}` : message;
    if (piece && !parts.some((p) => p.includes(piece))) parts.push(piece);
    current = current instanceof Error ? current.cause : undefined;
  }
  const [head = String(e), ...causes] = parts;
  const hint = hintFor(codes, text);
  return `${head}${causes.length > 0 ? ` (${causes.join("; ")})` : ""}${hint ? ` [${hint}]` : ""}`;
}

function hintFor(codes: readonly string[], text: string): string | undefined {
  if (codes.some((c) => TLS_CODES.has(c)) || TLS_TEXT.test(text)) return TLS_HINT;
  if (codes.some((c) => NETWORK_CODES.has(c)) || NETWORK_TEXT.test(text)) return NETWORK_HINT;
  return undefined;
}

function codeOf(e: unknown): string | undefined {
  const code = typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code : undefined;
}

/** an error's message; for a failed subprocess (execFile: "Command failed: …" then its
 *  stderr) the line that says why: the last "fatal:"/"error:" line, else the last line,
 *  behind whatever a caller put before "Command failed:" */
function messageOf(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  const lines = message
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const first = lines[0] ?? "";
  // also wrapped: "clone acme/x failed: Command failed: git clone …"
  const at = first.indexOf("Command failed:");
  if (lines.length <= 1 || at < 0) return first;
  const reason = lines.findLast((l) => /^(fatal|error):/i.test(l)) ?? lines.at(-1) ?? "";
  return `${first.slice(0, at)}${reason}`;
}
