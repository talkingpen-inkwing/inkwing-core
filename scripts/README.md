# Build scripts

Scripts are repository developer tools, not generated VM or compiler sources. `s9c.mjs` compiles through `@inkwing/compiler` and can run the result in Engine; `build-core-wasm.sh` stages the stock S9KE WASM and manifest from `@inkwing/engine`; `build-learn.mjs` assembles the static teaching site and stages the browser modules from both npm packages behind an import map.

All generated files go under ignored `build/`. Scripts do not download or bundle original ROM, firmware or book assets.
