# tsdraft

Draw 2D plans in code, see what each change did to the sheet, and export editable DXF and DWG and
plotted PDF. The plugin adds the `draw` skill and a local MCP server to Claude Code or Codex.

## First sheet

[Install tsdraft and the Blood compiler](../../blood/README.md#install) so that `tsdraft --version` works in
a new terminal. Then run the commands for your client.

```sh
# Claude Code
claude plugin install tsdraft --marketplace sc-frederick/tsdraft-blood

# Codex
codex plugin marketplace add sc-frederick/tsdraft-blood
codex plugin add tsdraft@surfside-software
```

To install from a local checkout instead, run the same commands from its root with `./` in place of
`sc-frederick/tsdraft-blood`.

Start a new session in an empty folder and try this request.

> Use the tsdraft draw skill to draw a 20 by 12 foot workshop. Dimension the two sides, show me the
> sheet and save the DXF and PDF.

The agent needs no project: a drawing is one `.blood` file.

## What runs

The client starts [`tsdraft mcp`](mcp.json), the command on your `PATH`. Nothing is downloaded. `render`
compiles and runs drawing files, writes pictures and says what changed. `execute` runs Blood programs that
the agent writes, and the compiler refuses them files, processes and the network. That check is not a
sandbox. Only open projects you trust. The tools run on your machine, and the client can share their
results with its model provider.

Review the client's prompts to approve tool calls. In a noninteractive session such as `codex exec`, the
client can cancel a call that needs approval. Use an interactive session or run `tsdraft render` from the
shell in that case.
