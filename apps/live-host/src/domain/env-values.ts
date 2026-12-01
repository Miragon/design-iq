/**
 * The Live Host's numbers, switches and choices from its environment, read strictly
 * (review L36): `Number("25s")` is NaN, and NaN turned the size limit and the shutdown
 * timer off without a word (a setTimeout of NaN fires at once, `size > NaN` is never
 * true). An unset or empty variable takes its default; anything else must read as
 * what the variable is, or the boot stops with the variable's name and its value.
 * Pure: the env is a parameter (server.ts hands it over).
 */
import { clientKey } from "./client-id.ts";

/** a value that cannot be what its variable is: the boot stops with this message */
export class EnvValueError extends Error {
  constructor(name: string, value: string, wants: string) {
    super(`${name} must be ${wants} (got "${value}")`);
    this.name = "EnvValueError";
  }
}

type Env = Readonly<Record<string, string | undefined>>;

/** the longest delay setTimeout keeps: Node runs a longer one after 1 ms (a
 *  TimeoutOverflowWarning), so a time in the env that reaches a timer is at most this */
export const MAX_TIMER_MS = 2_147_483_647;

/** the variable's value, trimmed; undefined when it is unset or empty */
function given(env: Env, name: string): string | undefined {
  const raw = env[name]?.trim();
  return raw === undefined || raw === "" ? undefined : raw;
}

/** a whole number in `[min, max]`, written as digits (no unit, no exponent) */
export function wholeNumber(
  env: Env,
  name: string,
  fallback: number,
  range: { min?: number; max?: number } = {},
): number {
  const raw = given(env, name);
  if (raw === undefined) return fallback;
  const min = range.min ?? 1;
  const max = range.max ?? Number.MAX_SAFE_INTEGER;
  const n = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    const wants =
      max === Number.MAX_SAFE_INTEGER ? `a whole number of at least ${min}` : `a whole number from ${min} to ${max}`;
    throw new EnvValueError(name, env[name] ?? "", wants);
  }
  return n;
}

const YES = new Set(["1", "true", "yes", "on"]);
const NO = new Set(["0", "false", "no", "off"]);

/** a switch: 1, true, yes or on; 0, false, no or off (any case); unset or empty is `fallback` */
export function onOff(env: Env, name: string, fallback = false): boolean {
  const raw = given(env, name)?.toLowerCase();
  if (raw === undefined) return fallback;
  if (YES.has(raw)) return true;
  if (NO.has(raw)) return false;
  throw new EnvValueError(name, env[name] ?? "", "1 or 0 (also true/false, yes/no, on/off)");
}

/** one of `choices` (any case); unset or empty is `fallback` */
export function oneOf<T extends string>(env: Env, name: string, choices: readonly T[], fallback: T): T {
  const raw = given(env, name)?.toLowerCase();
  if (raw === undefined) return fallback;
  const choice = choices.find((c) => c === raw);
  if (choice === undefined) throw new EnvValueError(name, env[name] ?? "", `one of ${choices.join(", ")}`);
  return choice;
}

/** an absolute http(s) URL; unset or empty is undefined */
export function httpUrl(env: Env, name: string): string | undefined {
  const raw = given(env, name);
  if (raw === undefined) return undefined;
  if (!/^https?:$/.test(URL.parse(raw)?.protocol ?? "")) {
    throw new EnvValueError(name, env[name] ?? "", "an absolute http(s) URL");
  }
  return raw;
}

/** an OAuth client id as one goes into a command line or a list: letters, digits and
 *  . _ : @ / + = - (an Entra ID GUID, a Keycloak client, a URL-shaped id), no spaces */
const CLIENT_ID = /^[A-Za-z0-9._:@/+=-]{1,256}$/;

/** a list of OAuth client ids, separated by commas or blanks; unset or empty is undefined.
 *  A GUID (Entra ID's) comes back in lower case, as its tokens name it (domain/client-id.ts) */
export function clientIds(env: Env, name: string): string[] | undefined {
  const raw = given(env, name);
  if (raw === undefined) return undefined;
  const ids = raw.split(/[\s,]+/).filter(Boolean);
  if (ids.length === 0 || ids.some((id) => !CLIENT_ID.test(id))) {
    throw new EnvValueError(
      name,
      env[name] ?? "",
      "OAuth client ids separated by commas (letters, digits and . _ : @ / + = -)",
    );
  }
  return [...new Set(ids.map(clientKey))];
}
