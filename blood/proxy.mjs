// A proxy can observe even a descriptor read. Where the host can
// identify one, leave its reads to the original consumer. There is no
// standard browser equivalent, so the adapter has no required import.
export const isProxy = globalThis.process?.getBuiltinModule?.("util")?.types?.isProxy;
