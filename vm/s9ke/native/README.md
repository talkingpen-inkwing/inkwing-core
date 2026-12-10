# S9KE native VM source

This directory is the canonical C implementation used to build the S9KE WebAssembly core. Keep source and include files here. `npm run build:wasm` writes the WASM binary and its hash manifest to the ignored `build/firmware/` directory; generated files do not belong in this directory or in Git.
