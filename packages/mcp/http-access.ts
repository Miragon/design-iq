/**
 * Who may call the read-only MCP server over HTTP (http.ts), decided from its
 * environment before it listens. It serves a content repo, which is often private,
 * and with the todo tracker configured it answers list_todos with the server's own
 * tracker token: a server that is open to the network by mistake gives both away.
 *
 *   MCP_HOST    the address it binds, 127.0.0.1 unless set. On the loopback it is
 *               for programs on this computer: it answers only a request that names
 *               localhost, 127.0.0.1 or [::1] as its Host, so a web page that points
 *               its own DNS name at 127.0.0.1 (DNS rebinding) is refused, 403.
 *   MCP_TOKEN   the bearer token clients send ("Authorization: Bearer <token>").
 *               Optional on the loopback, required on any other address.
 *   MCP_PUBLIC  "1" serves another address without a token: for content meant to be
 *               public (the bundled example), never with the todo tracker.
 *
 * The todo tracker (DESIGNIQ_TODOS_REPO + DESIGNIQ_TODOS_TOKEN) requires MCP_TOKEN
 * wherever the server listens.
 */

export interface HttpAccess {
  host: string;
  port: number;
  /** the bearer token every /mcp request must carry; undefined = none required */
  token: string | undefined;
  /** answer only requests whose Host names the loopback (DNS rebinding) */
  localOnly: boolean;
}

/** an address only this computer reaches */
export function isLoopback(host: string): boolean {
  const bare = host.replace(/^\[(.*)\]$/, "$1").toLowerCase();
  return bare === "localhost" || bare === "::1" || /^127(\.\d{1,3}){3}$/.test(bare);
}

/** the access the environment asks for, or an Error that says why the server must not start */
export function httpAccessFromEnv(env: Record<string, string | undefined>, opts: { todos: boolean }): HttpAccess {
  const host = env.MCP_HOST || "127.0.0.1";
  const port = Number(env.PORT ?? 8080);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error(`PORT must be a port number, got '${env.PORT}'`);
  const token = env.MCP_TOKEN || undefined;
  const localOnly = isLoopback(host);
  if (!token && opts.todos) {
    throw new Error(
      "the todo tracker is configured (DESIGNIQ_TODOS_REPO + DESIGNIQ_TODOS_TOKEN) but MCP_TOKEN is not: " +
        "list_todos would ask the tracker with this server's token for anyone who calls it. Set MCP_TOKEN.",
    );
  }
  if (!token && !localOnly && env.MCP_PUBLIC !== "1") {
    throw new Error(
      `MCP_HOST=${host} serves the network, and without MCP_TOKEN anyone who reaches it reads the content repo. ` +
        "Set MCP_TOKEN (clients send it as a bearer token), bind the loopback (MCP_HOST=127.0.0.1), " +
        "or set MCP_PUBLIC=1 for content meant to be public.",
    );
  }
  return { host, port, token, localOnly };
}
