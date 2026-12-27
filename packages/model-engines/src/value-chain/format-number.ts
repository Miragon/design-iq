/** A number of a value chain as its format writes it. */
import { COORDINATE_LIMIT } from "@miragon/value-chain-schema-model";

export class FormatNumber {
  readonly #n: number;
  /** the number at the serializer's three decimals */
  readonly written: number;

  constructor(n: number) {
    this.#n = n;
    this.written = Math.round(n * 1000) / 1000;
  }

  /** whether the write rounds it */
  get isRounded(): boolean {
    return this.written !== this.#n;
  }

  /** whether what is written is a coordinate the schema model reads: finite, within plus or minus its limit */
  get isCoordinate(): boolean {
    return Number.isFinite(this.written) && Math.abs(this.written) <= COORDINATE_LIMIT;
  }
}
