/**
 * OAuth client ids as LIVE_OIDC_ALLOWED_CLIENTS compares them. Entra ID's are GUIDs,
 * which it takes in any case (a `client_id` of upper-case letters signs in like the
 * lower-case one) and writes in lower case into a token's `azp` and `appid`. An
 * administrator who copies an id in upper case would otherwise pass every check of
 * the boot and then see every token refused. Any other id (a Keycloak client, a URL)
 * stays exact: such an IdP may tell `designiq-web` from `DESIGNIQ-WEB`.
 *
 * Pure: no env, no I/O.
 */

/** a GUID (8-4-4-4-12 hex digits): fixed lengths, so a linear match */
const GUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** the form a client id is compared in: a GUID in lower case, anything else as it is */
export function clientKey(id: string): string {
  return GUID.test(id) ? id.toLowerCase() : id;
}
