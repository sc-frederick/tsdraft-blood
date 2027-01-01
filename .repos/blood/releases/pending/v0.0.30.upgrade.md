# Upgrading to Blood 0.0.30

Agent-facing migration sheet from `v0.0.29` to `v0.0.30`. For the user-facing changelog, see the GitHub Release body (archived at `releases/v0.0.30.md`). For the raw signature diff across `std/` and `pkg/`, see `api-diff.txt` (`0 removed, 0 changed, 0 added`).

> [!WARNING]
> Early pre-alpha; no backward compatibility before 1.0. Crypto and TLS (`std.crypto`, `pkg/crypto`, `pkg/bls`, `pkg/jwt`, `pkg/kzg`, `pkg/merkle`, `pkg/secp256k1`, `pkg/tls`) and their bindings are unaudited; do not use in production.

## 1. Upgrade commands

```sh
blood update
BLOOD_TOOLCHAIN=local blood pkg update
BLOOD_TOOLCHAIN=local blood rewrite --to 0.0.30 --from 0.0.29
# commit package.lock first (or pass --allow-dirty)
BLOOD_TOOLCHAIN=local blood rewrite --to 0.0.30 --from 0.0.29 --apply
blood load .
blood check && blood lint && blood test
```

Notes on `blood rewrite`:
- `releases/migrations/to-0.0.30.blood` carries 0 automatic symbol rules (`0` `.Rename`, `0` `.Note`); running `blood rewrite --to 0.0.30 --from 0.0.29 --apply` updates a root manifest's `toolchain:` pin to `0.0.30`.
- Prefix `BLOOD_TOOLCHAIN=local` on pre-bump commands (including `blood pkg update` and `blood rewrite`) when upgrading a trusted checkout pinned below `0.0.30` (such as `0.0.29`); explicit `BLOOD_TOOLCHAIN=0.0.29` and `blood rewrite --from 0.0.29` continue to work. Pass `--allow-dirty` if the working tree has uncommitted edits.
- Update any external toolchain pin files manually to `0.0.30` (for example via `blood toolchain use 0.0.30`).

## 2. Behavioral and toolchain changes

### Non-Windows AArch64 requires Clang 18+ or Apple Clang 17+

Targeting non-Windows AArch64 (including Linux arm64 and macOS arm64) now requires upstream Clang 18 or newer, or Apple Clang 17 or newer (matching the existing in-process `libLLVM` 18+ floor). Windows arm64 and non-AArch64 targets keep their existing Clang 16+ floor.

- On Debian 12 (`bookworm`) arm64, install `clang-19` and `lld-19` (`clang-18` is not packaged in `bookworm` `main`).
- On other Linux arm64 hosts or cross-compilation setups, install Clang 18+ on `PATH` or point `BLOOD_CC` at a supported Clang 18+ binary.
- On macOS arm64, use Apple Clang 17+ (or upstream Clang 18+).
- Compiler wrappers that print conflicting or ambiguous version banners are rejected on non-Windows AArch64.

### Rebinding a lent local while an inline slot borrow is live

Rebinding a borrowed (lent) local variable while an inline slot borrow derived from it is still live is now rejected (including across sibling call arguments). Returning or storing a `view buf<T>` formed from a lent local is likewise rejected with `view_escapes`.

- Bind the replacement value to a fresh local variable, finish reading the inline borrow before reassigning, or `.clone()` the value when it must outlive the rebind.

### `pkg/grammar` cumulative tag-dispatch limits

Tag-dispatch compilation now enforces cumulative per-grammar limits of 65,536 states and 262,144 suffixes, returning `ERR_LIMIT` (`BG_ERR_LIMIT` in the C API) when exceeded (for example, on very long exclude patterns).

- Split or simplify oversized exclude patterns if grammar compilation returns `ERR_LIMIT`.

### `OLDEST_CHECKOUT_PIN` raised to `0.0.30`

Manifest `toolchain:` pins older than `0.0.30` are no longer auto-dispatched. Use `BLOOD_TOOLCHAIN=local` (or an explicit `BLOOD_TOOLCHAIN=0.0.29`) for trusted older checkouts.

## 3. Public `std/` and `pkg/` API diff

None (`0 removed, 0 changed, 0 added`).
