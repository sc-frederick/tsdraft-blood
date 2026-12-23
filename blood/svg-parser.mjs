// Blood returns UTF-16 offsets. Slice the original string so even lone
// surrogates survive TextEncoder and no attribute needs a UTF-8 decoder.
export function parseSVG(svg, call) {
  // A tag needs three words for at least three characters, an attribute
  // three for at least five, and a run of text one for at least one.
  if (!call || !svg.length || svg.length > 0x1fffffff) return undefined;

  const bytes = new TextEncoder().encode(svg);
  const records = call("tsdraft_svg_parse", bytes, 4 * svg.length, true);

  if (!records) return undefined;

  const view = new DataView(records.buffer, records.byteOffset, records.byteLength);
  const word = (offset) => view.getUint32(offset, true);
  let at = 0;
  let end = 0;
  let attributes = 0;

  return {
    next() {
      if (at === view.byteLength) return undefined;
      const start = end;
      const header = word(at);
      at += 4;
      end = header & 0x7fffffff;

      if (header & 0x80000000) {
        attributes = at;

        return {
          closing: "",
          tag: undefined,
          hasAttributes: false,
          selfClosing: false,
          between: svg.slice(start, end),
        };
      }

      const nameEnd = word(at);
      const flags = word(at + 4);
      const closing = flags & 0x80000000 ? "/" : "";
      attributes = at + 8;
      at = attributes + 12 * (flags & 0x3fffffff);

      return {
        closing,
        tag: svg.slice(start + 1 + closing.length, nameEnd),
        hasAttributes: attributes !== at,
        selfClosing: Boolean(flags & 0x40000000),
        between: undefined,
      };
    },
    attributes(visit) {
      for (let i = attributes; i < at; i += 12) {
        const nameStart = word(i);
        const nameEnd = word(i + 4);
        const valueEnd = word(i + 8);
        visit(svg.slice(nameStart, nameEnd), svg.slice(nameEnd + 2, valueEnd));
      }
    },
  };
}
