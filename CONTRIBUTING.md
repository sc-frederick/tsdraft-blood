# Contributing

This is a fork of [tsdraft](https://github.com/Surfside-Software/tsdraft). Report a problem
with the published `tsdraft` package there.

- `blood` is the default branch and holds the port. Branch from it and open pull requests to it.
- `main` mirrors upstream and holds none of the port. Don't commit to it.

To bring in upstream changes, update `main` from upstream, then merge it into a branch from
`blood`. A change to the TypeScript library usually needs the same change in `blood/`. The
comparisons in CI fail until both agree.

This fork publishes nothing. The npm package comes from upstream.

The rules for changing the TypeScript are in [docs/agents](docs/agents/README.md): the ones that
hold for every change, and a page for each part of the library. [AGENTS.md](AGENTS.md) has the
rules for the Blood code.
