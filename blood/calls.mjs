// All operations use the same two-slice ABI. A call owns the returned bytes. Loading an engine needs
// only this list, so a process that makes one kind of call leaves the adapters of the others unread.
export const symbols = [
  "tsdraft_compress_page",
  "tsdraft_drawing_r12",
  "tsdraft_model",
  "tsdraft_lint",
  "tsdraft_lint_input",
  "tsdraft_lint_dwg",
  "tsdraft_object_read",
  "tsdraft_read_container",
  "tsdraft_measure",
  "tsdraft_handles",
  "tsdraft_quick",
  "tsdraft_import_dwg_with",
  "tsdraft_import_dxf_with",
  "tsdraft_check_read",
  "tsdraft_import_dwg",
  "tsdraft_import_dwg_geometry",
  "tsdraft_import_dxf",
  "tsdraft_import_dxf_geometry",
  "tsdraft_dxf_read",
  "tsdraft_dxf_document",
  "tsdraft_sha256",
  "tsdraft_check_edit",
  "tsdraft_rewrite_dwg",
  "tsdraft_rewrite_dxf",
  "tsdraft_rewrite_supported",
  "tsdraft_raster",
  "tsdraft_output",
  "tsdraft_held",
  "tsdraft_dwg",
  "tsdraft_standard",
  "tsdraft_cli_edit_checks",
  "tsdraft_cli_read_set",
  "tsdraft_cli_review",
  "tsdraft_cli_summaries",
  "tsdraft_markup",
  "tsdraft_auxiliary",
  "tsdraft_edit_audit",
  "tsdraft_schedule",
  "tsdraft_plot",
  "tsdraft_deflate",
  "tsdraft_pdf",
];

// Only a buffer reservation before the call is safe to retry at a smaller
// size. A renderer can itself throw a RangeError after starting work.
export class BufferAllocationError extends RangeError {
  constructor(capacity, message) {
    super(message);
    this.capacity = capacity;
  }
}

export function outputBuffer(scratch, capacity) {
  if (capacity <= scratch.length) return scratch.subarray(0, capacity);

  try {
    return new Uint8Array(capacity);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new BufferAllocationError(capacity, error.message);
  }
}

export function result(symbol, output, written, optional) {
  if (written === 0 && optional) return undefined;

  if (!written || written > output.length) throw new RangeError("Blood refused " + symbol);

  return output.slice(0, written);
}
