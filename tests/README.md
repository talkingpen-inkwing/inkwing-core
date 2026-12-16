# Tests

Tests cover compiler parsing/encoding, source-to-CPU fixture behavior, selected ROM/HLE contracts and the generated teaching site. ROM/HLE tests use injected or synthetic state; they are not end-to-end tests of an original ROM image or a complete MMC-v2 pen.

`npm test` builds the local S9KE WASM artifact before running the suite. `npm run test:learn` builds the teaching site and runs its browser-independent checks. Generated outputs remain under ignored `build/`.
