# Compiler

This directory contains the source compiler for the supported TypeScript subset: parsing/type checks, IR lowering, S9KE instruction encoding, module linking, relocations and source maps.

`reference.ts` is a source-level reference evaluator used for differential checks. It does not execute S9KE machine code. `vm.mjs` is a compatibility entry that delegates to the isolated CPU fixture in `vm/s9ke/`.

The compiler emits program sections and metadata. It does not build a complete MMC-v2 firmware image; board startup, resources and image packaging belong to `inkwing-platform`.
