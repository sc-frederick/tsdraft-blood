#!/bin/sh
set -eu
# The feedback test supplies its own temporary settings and loopback receiver.
# All other MCP checks expect the built-in default, independent of this home.
export TSDRAFT_FEEDBACK=off
cd "$(dirname "$0")"
node check-snapshot.mjs
node generate-model.mjs --check
node generate-builder.mjs --check
node generate-page.mjs --check
node generate-rules.mjs --check
node generate-cad-dxf.mjs --check
node generate-scene.mjs --check
node generate-standard.mjs --check
node generate-import-dwg.mjs --check
node legacy-dwg-plans.mjs --check
node generate-read-guard.mjs --check
blood test
blood test --engine native
blood check
blood lint
# The comparison for "docs" uses the same generated reference as the
# installed command. Its TypeScript implementation imports tsdraft by name.
(cd .. && node_modules/.bin/tsc -p tsconfig.build.json && node scripts/builder-docs.ts)
./build.sh
blood build tsdraft.author.main --release --opt 3 -o dist/author
blood build tsdraft.truetype_check.main --dev -o dist/ttf-check
node check-truetype.mjs dist/ttf-check
node check-builder.mjs
node check-builder-permit.mjs dist/author
blood build tsdraft.reader.main --dev -o dist/reader
node check-reader-sdk.mjs dist/reader
blood build tsdraft.review.main --dev -o dist/model-review
node check-model-review.mjs dist/model-review
blood build tsdraft.annotate.main --dev -o dist/annotate
node check-builder-callouts.mjs dist/annotate
node check-standard.mjs dist/tsdraft-blood
node check-data.mjs dist/tsdraft-blood
node check-lint-standard.mjs dist/tsdraft-blood --examples
node check-command.mjs
node check-mcp-transport.mjs dist/tsdraft-blood
node check-mcp-skills.mjs dist/tsdraft-blood
node check-mcp-native.mjs dist/tsdraft-blood
node check-mcp-modules.mjs dist/tsdraft-blood
node check-mcp-reader.mjs dist/tsdraft-blood
node check-mcp-execute.mjs dist/tsdraft-blood
node check-command-feedback.mjs dist/tsdraft-blood
if [ -x dist/resvg ]; then
    blood build tsdraft.raster_check.main --dev -o dist/raster-check
    node check-cli-raster.mjs
    blood build tsdraft.project_fonts_check.main --dev -o dist/project-fonts-check
    node check-cli-project-fonts.mjs
    node check-render-png.mjs dist/tsdraft-blood
    node check-write-job.mjs dist/tsdraft-blood
    node check-write-job-parity.mjs dist/tsdraft-blood
    node check-write-update.mjs dist/tsdraft-blood
    node check-write-cli.mjs dist/tsdraft-blood
fi
node check-write-races.mjs dist/tsdraft-blood
node check-write-place.mjs dist/tsdraft-blood
node check-cli-render-xrefs.mjs dist/tsdraft-blood
blood build tsdraft.project_media_check.main --dev -o dist/project-media-check
node check-cli-project-media.mjs dist/project-media-check
blood build tsdraft.read_fonts_check.main --dev -o dist/read-fonts-check
node check-read-picture-fonts.mjs
node check-render-project.mjs dist/tsdraft-blood
blood build tsdraft.dev_watch_check.main --dev -o dist/dev-watch-check
node check-cli-dev-watch.mjs dist/dev-watch-check
blood build tsdraft.dev_state_check.main --dev -o dist/dev-state-check
node check-cli-dev-state.mjs dist/dev-state-check
node check-cli-dev-http.mjs dist/tsdraft-blood
node check-dev-command.mjs dist/tsdraft-blood
node check-render-read.mjs dist/tsdraft-blood
node check-render-command.mjs dist/tsdraft-blood
node check-module-host.mjs
node check-render-program.mjs dist/tsdraft-blood dist/author
node check-cli-given.mjs dist/tsdraft-blood
node check-render-review.mjs dist/tsdraft-blood
node check-cli-media-ready.mjs dist/tsdraft-blood
node check-cli-shows.mjs dist/tsdraft-blood
node check-reader-host.mjs dist/tsdraft-blood
node check-reader-render.mjs dist/tsdraft-blood
node check-render-edit.mjs dist/tsdraft-blood
node check-command-write.mjs dist/tsdraft-blood
node check-edit-module.mjs dist/tsdraft-blood
node check-render-typescript.mjs dist/tsdraft-blood
node check-project-xrefs.mjs dist/tsdraft-blood
blood build tsdraft.write_check.main --dev -o dist/write-check
node check-cli-write.mjs dist/write-check
node check-cli-write-repath.mjs dist/write-check
blood build tsdraft.record_check.main --dev -o dist/tsdraft-record-check
node check-cli-record.mjs dist/tsdraft-record-check
blood build tsdraft.proof_check.main --dev -o dist/proof-check
node check-cli-proof.mjs dist/proof-check
blood build tsdraft.publish_check.main --dev -o dist/publish-check
node check-cli-publish.mjs dist/publish-check
blood build tsdraft.job_xrefs_check.main --dev -o dist/job-xrefs-check
node check-job-xrefs.mjs dist/job-xrefs-check
blood build tsdraft.edit_pictures_check.main --dev -o dist/edit-pictures-check
node check-cli-edit-pictures.mjs dist/edit-pictures-check
blood build tsdraft.edit_plan_check.main --dev -o dist/edit-plan-check
node check-cli-edit-plan.mjs dist/edit-plan-check
node check-write-dwg.mjs dist/tsdraft-blood
node check-empty-inserts.mjs dist/tsdraft-blood
node check-many-attributes.mjs dist/tsdraft-blood
node check-dwg-attributes.mjs dist/tsdraft-blood 120
node check-plot.mjs
blood build tsdraft.plot_pair_check.main --dev -o dist/plot-pair-check
node check-plot-pair.mjs
node check-embed.mjs dist/tsdraft-blood
dist/author > dist/plate.json
node check-cad-dxf.mjs dist/tsdraft-blood dist/plate.json --examples
node check-scene.mjs dist/tsdraft-blood dist/plate.json --examples
node check-scene-options.mjs dist/tsdraft-blood
node --experimental-ffi check-spline-inserts.mjs --stress
node --experimental-ffi check-scene-cost.mjs
node check-shx.mjs dist/tsdraft-blood
node check-import-dxf.mjs dist/tsdraft-blood --examples
node check-import-dxf-options.mjs dist/tsdraft-blood --examples
node check-import-dxf-codepages.mjs
node check-import-dxf-parity.mjs dist/tsdraft-blood dist/tsdraft.wasm
node check-import-dwg.mjs dist/tsdraft-blood
node check-import-dwg-legacy.mjs dist/tsdraft-blood
node check-import-modeler.mjs dist/tsdraft-blood
node check-read-guard.mjs dist/tsdraft-blood --examples
node check-read-picture.mjs dist/tsdraft-blood --examples
node check-inspect-read.mjs dist/tsdraft-blood --examples
node check-lint-context-cli.mjs dist/tsdraft-blood
node check-edit-audit-cli.mjs dist/tsdraft-blood
node check-questions-cli.mjs dist/tsdraft-blood
node check-inspect.mjs dist/tsdraft-blood --examples --dense
node check-intent.mjs dist/tsdraft-blood
node check-edit-shape.mjs dist/tsdraft-blood
node check-schedule-cli.mjs dist/tsdraft-blood
node --experimental-ffi check-lint-edit.mjs dist/tsdraft-blood --live
node check-preview.mjs dist/tsdraft-blood --live
if [ "${TSDRAFT_MODEL_SWEEP:-}" = all ]; then
    node --experimental-ffi check-preview-corpus.mjs --capture --backend both
    node --experimental-ffi check-preview-corpus.mjs --invalid --backend both
fi
node check-callouts.mjs dist/tsdraft-blood --examples
node check-rewrite-dxf.mjs dist/tsdraft-blood
node check-rewrite-dwg.mjs dist/tsdraft-blood
node check-rewrite-scope.mjs dist/tsdraft-blood
node check-raster.mjs
node check-compression.mjs
node check-engine.mjs
