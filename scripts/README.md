# Build scripts

Scripts are repository developer tools, not generated VM or compiler sources. `s9c.mjs` is the compiler CLI; `build-core-wasm.sh` builds the native S9KE CPU source; `build-learn.mjs` assembles the static teaching site from checked-in course content and generated WASM.

All generated files go under ignored `build/`. Scripts do not download or bundle original ROM, firmware or book assets.
