/**
 * The server's two names (ADR 0010): the id clients key it by, and the one name the
 * user sees. A module of its own, so the .mcpb build (scripts/build-mcpb.ts) and the
 * manifest's text (scripts/manifest-text.ts) take the name without loading the server.
 */

/** serverInfo.name: the server key both artifacts use (.mcp.json, the .mcpb manifest) */
export const SERVER_NAME = "designiq-local";
/** serverInfo.title: the one name the user sees, in both kinds, as the .mcpb manifest's display_name */
export const SERVER_TITLE = "Miragon Design";
