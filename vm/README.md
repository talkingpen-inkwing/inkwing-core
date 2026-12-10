# VM

This directory contains the S9KE CPU execution model and its isolated function fixture. It is not a complete talking-pen or MMC-v2 device VM.

The native C CPU implementation is in [`s9ke/native/`](s9ke/native/README.md). `npm run build:wasm` builds it into the ignored `build/firmware/` output. The JavaScript fixture loads compiled functions into isolated PRAM and checks their ABI, stack bounds and result.

Board peripherals, SD-card behavior and complete firmware boot profiles are outside this directory and belong to `inkwing-platform`.
