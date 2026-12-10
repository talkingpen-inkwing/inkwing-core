# SN95303 ROM interfaces and HLE

This is source code for a fixed SN95303 ROM compatibility profile. It contains no ROM image bytes:

- `profile.ts`: address ranges and ROM identity hashes.
- `services.ts`, `file.ts`, `subset.ts`: named entry points, argument metadata and compiler bindings.
- `boot-format.ts`, `segment-format.ts`: image/segment format helpers.
- `hle/`: explicit software models for selected service calls.

The HLE code is not a ROM emulator and does not by itself run an original firmware image. Every handler is a partial model with an explicit caller contract. `learn/` does not use this layer; the board-independent CPU exercises run compiled instructions through the S9KE CPU VM.

Fixed-image addresses and reverse-engineering process notes are maintained in local-only documentation, not in this public-facing source tree.
