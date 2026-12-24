// @ts-check
/**
 * @param {Uint8Array} bytes
 * @returns {Map<string, string>}
 */
export function parseCatalog(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  const little = magic === 0x950412de;
  if (!little && magic !== 0xde120495) throw new Error("Invalid MO magic");
  /** @param {number} offset */
  const word = (offset) => view.getUint32(offset, little);
  if (word(4) !== 0) throw new Error("Unsupported MO revision");

  const count = word(8);
  const original = word(12);
  const translated = word(16);
  const decoder = new TextDecoder("utf-8", { fatal: true });

  /**
   * @param {number} table
   * @param {number} index
   */
  const read = (table, index) => {
    const length = word(table + index * 8);
    const offset = word(table + index * 8 + 4);
    if (offset + length >= bytes.length || bytes[offset + length] !== 0) {
      throw new Error("Invalid MO string bounds");
    }
    return decoder.decode(bytes.subarray(offset, offset + length));
  };

  /** @type {Map<string, string>} */
  const catalog = new Map();
  for (let index = 0; index < count; index++) {
    catalog.set(read(original, index), read(translated, index));
  }
  return catalog;
}
