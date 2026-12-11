/**
 * zod without its JIT, set before any schema exists: the view imports this first,
 * so it runs before ext-apps creates its schemas. With the JIT on, zod probes
 * `new Function("")` once, and a CSP without 'unsafe-eval' reports that probe as a
 * violation even though zod catches the error (seen in the self-test).
 */
import { config } from "zod/v4";

config({ jitless: true });
