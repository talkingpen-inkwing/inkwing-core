# S9KE CPU VM

The CPU model executes S9KE instruction words under explicit feature flags. `native/` is the canonical C implementation; `function-fixture.mjs` creates a bounded environment for running compiler output, and `assets.mjs` loads the generated, hash-identified WASM.

The fixture is not a cycle-accurate silicon model, a fixed-ROM emulator or a complete pen VM. Supported instructions and evidence limits are documented in [`docs/board-test/s9ke-instruction-reference.md`](../../docs/board-test/s9ke-instruction-reference.md).

Build generated assets with `npm run build:wasm`; they go under ignored `build/firmware/`.
