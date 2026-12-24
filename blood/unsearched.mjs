// The worker finds a drawing's xrefs by their paths and names each one it
// can't draw. Without --project-xrefs the Blood command looks for none, so it
// keeps the picture's own count. Give the checks the worker's diagnostics
// with that count in place of the names.
const GROUP = "The pictures draw nothing for ";

export function unsearched(diagnostics, count) {
  const list = diagnostics.filter((d) => !/^(The|\d+ more) xrefs? /.test(d.message));

  if (count === undefined || count === 0) return list;
  const last = list.findLastIndex((d) => d.message.startsWith(GROUP));
  const near = list.findIndex((d) => d.message.startsWith("The pictures draw "));

  list.splice(last >= 0 ? last + 1 : near >= 0 ? near : list.length, 0, {
    rule: "read-picture",
    severity: "warning",
    message: `${GROUP}${count} of "an xref whose drawing is not given", which the read does not keep or the picture cannot draw`,
  });

  return list;
}
