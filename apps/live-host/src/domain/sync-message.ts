/**
 * Hocuspocus wire-envelope peek (#115) — every ws message reaches
 * beforeHandleMessage, but only SYNC payloads are ever applied to the Y.Doc.
 * Awareness became first-class traffic with live cursors (a moving pointer is
 * ~30 msgs/s per user, forever): counting those bytes against the doc-size
 * guard would steadily inflate its estimate (forcing pointless full re-encodes
 * to re-anchor) and, on a doc already at the cap, CLOSE the session on a mere
 * cursor move — including for someone only viewing.
 *
 * The envelope is lib0-encoded: varString(documentName) then
 * varUint(messageType). We skip the string and read the type — no payload
 * decode, no lib0 dependency (the varint scheme is 7 data bits per byte,
 * high bit = continuation).
 */

// the two Hocuspocus MessageTypes whose payload mutates the document
const SYNC = 0;
const SYNC_REPLY = 4;

/** true when this raw ws message can grow the Y.Doc (sync protocol) — and,
 *  conservatively, for anything malformed/truncated: an unparseable message
 *  still counts against the cap, Hocuspocus rejects it on its own later */
export function growsDocument(message: Uint8Array): boolean {
  try {
    let pos = 0;
    const readVarUint = (): number => {
      let value = 0;
      let shift = 0;
      for (;;) {
        if (pos >= message.length) throw new Error("truncated");
        const byte = message[pos++]!;
        value |= (byte & 0x7f) * 2 ** shift; // * not << — stays exact past 31 bits
        shift += 7;
        if (byte < 0x80) return value;
        if (shift > 53) throw new Error("varint too long");
      }
    };
    const nameLength = readVarUint(); // documentName: varUint byteLength + utf8 bytes
    pos += nameLength;
    if (pos > message.length) throw new Error("truncated");
    const type = readVarUint();
    return type === SYNC || type === SYNC_REPLY;
  } catch {
    return true;
  }
}

/**
 * The y-protocols payload of a sync message (#H8/M3, the history check in collab.ts):
 * a client's state vector (sync step 1: the clients and clocks it already holds) or
 * an update (sync step 2, or a plain update). undefined for any other message, and
 * for one too short to read. Wire form after the envelope: varUint(syncType: 0 step
 * 1, 1 step 2, 2 update) then varUint8Array(payload).
 */
export function syncPayload(message: Uint8Array): { kind: "state" | "update"; data: Uint8Array } | undefined {
  try {
    let pos = 0;
    const readVarUint = (): number => {
      let value = 0;
      let shift = 0;
      for (;;) {
        if (pos >= message.length) throw new Error("truncated");
        const byte = message[pos++]!;
        value |= (byte & 0x7f) * 2 ** shift;
        shift += 7;
        if (byte < 0x80) return value;
        if (shift > 53) throw new Error("varint too long");
      }
    };
    const nameLength = readVarUint(); // the document name (read first: pos moves)
    pos += nameLength;
    const type = readVarUint();
    if (type !== SYNC && type !== SYNC_REPLY) return undefined;
    const syncType = readVarUint();
    if (syncType > 2) return undefined;
    const length = readVarUint();
    if (pos + length > message.length) return undefined;
    return { kind: syncType === 0 ? "state" : "update", data: message.subarray(pos, pos + length) };
  } catch {
    return undefined;
  }
}
