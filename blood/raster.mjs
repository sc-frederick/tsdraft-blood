export function rasterAPI(call) {
  return {
    rasterSize(input) {
      if (!(input instanceof Uint8Array) || input.length < 4) return undefined;
      const bytes = call("tsdraft_raster", input, 8, true);

      if (!bytes) return undefined;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

      return [view.getUint32(0, true), view.getUint32(4, true)];
    },
  };
}
