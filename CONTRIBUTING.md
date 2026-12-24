# Contributing

This is a fork of [tsdraft](https://github.com/Surfside-Software/tsdraft), written in Blood. Report a
problem with the `tsdraft` package on npm there, and one with this version here.

- Branch from `blood` and open pull requests to it. `main` mirrors upstream and holds none of this code.
- [AGENTS.md](AGENTS.md) says how to work here, and [docs/agents](docs/agents/README.md) what a change to
  each part must keep.
- [DEVELOPMENT.md](DEVELOPMENT.md) has the commands and what CI runs.

A drawing made here is the drawing tsdraft 0.9.1 makes from the same calls, byte for byte in DXF. The
answers of 0.9.1 are recorded in [blood/reference](blood/reference/README.md), and the tests compare
with them. A change that alters output needs a reason in the pull request and the new answer recorded.
