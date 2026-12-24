#!/bin/sh
# Build the programs the saved runs use, for "repeat". Development builds do.
#   blood/reference/programs.sh [FOLDER]     defaults to blood/dist
set -eu
cd "$(dirname "$0")/.."
out=${1:-dist}
mkdir -p "$out"
while read -r name entry; do
    blood build "$entry" --dev -o "$out/$name"
done <<'LIST'
tsdraft-blood tsdraft.main
repeat tsdraft.reference.repeat.main
author tsdraft.author.main
ttf-check tsdraft.truetype_check.main
reader tsdraft.reader.main
model-review tsdraft.review.main
annotate tsdraft.annotate.main
project-fonts-check tsdraft.project_fonts_check.main
project-media-check tsdraft.project_media_check.main
read-fonts-check tsdraft.read_fonts_check.main
dev-state-check tsdraft.dev_state_check.main
write-check tsdraft.write_check.main
tsdraft-record-check tsdraft.record_check.main
proof-check tsdraft.proof_check.main
publish-check tsdraft.publish_check.main
job-xrefs-check tsdraft.job_xrefs_check.main
edit-pictures-check tsdraft.edit_pictures_check.main
edit-plan-check tsdraft.edit_plan_check.main
plot-pair-check tsdraft.plot_pair_check.main
LIST
