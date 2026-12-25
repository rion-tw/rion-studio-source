import { closeSync, openSync, writeFileSync, writeSync } from "node:fs";

const ARRAY_END = "\n]\n";

/**
 * Persists a growing evidence journal as one pretty-printed JSON array.
 *
 * Serializing the whole journal again for each entry blocked Electron's main
 * thread for longer the more a journey had already recorded, which slowed the
 * very runtime under observation. An append replaces only the closing bracket,
 * so its cost no longer depends on the journal. Every append is still durable
 * before it returns, and closes the file so directory watchers see the change.
 */
export class JsonArrayJournalFile {
  #entries = 0;
  /** Bytes of the last complete array, or null when it must be written whole. */
  #size: number | null = null;

  constructor(
    private readonly path: string,
    /** The file is compacted to the retained entries when it reaches this count. */
    private readonly maximumEntries: number
  ) {}

  append(entry: unknown, retained: readonly unknown[]): void {
    const size = this.#size;
    // A write that throws leaves an unknown tail; the next append rewrites it.
    this.#size = null;
    if (size === null || this.#entries >= this.maximumEntries) {
      const journal = Buffer.from(`${JSON.stringify(retained, null, 2)}\n`);
      writeFileSync(this.path, journal);
      this.#entries = retained.length;
      this.#size = journal.length;
      return;
    }
    const position = size - ARRAY_END.length;
    const tail = Buffer.from(`,${JSON.stringify([entry], null, 2).slice(1)}\n`);
    const file = openSync(this.path, "r+");
    try {
      let written = 0;
      while (written < tail.length) {
        written += writeSync(file, tail, written, tail.length - written, position + written);
      }
    } finally {
      closeSync(file);
    }
    this.#entries += 1;
    this.#size = position + tail.length;
  }
}
