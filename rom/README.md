# ROM compatibility layer

This directory contains source code describing fixed SN95303 ROM identities and interfaces, plus software HLE models for selected calls. **It does not contain ROM binaries.** `profile.ts` stores identity metadata and hashes; `services.ts` and the other modules describe or model interfaces and behavior.

These files are not the CPU instruction VM. The `hle/` modules simulate selected ROM services when a caller explicitly wires them into a compatible runtime. They do not execute the original ROM image or establish complete firmware compatibility.

The TypeScript teaching site does not import this directory. Fixed-image research notes and process records are kept locally, outside the tracked repository.
