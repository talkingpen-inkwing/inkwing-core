# SN95303 ROM HLE models

This directory contains **partial host-side models of selected calls** from one fixed SN95303 ROM profile. It does not contain ROM bytes, execute the ROM image, or drive the chip's electrical peripherals. The profile currently records ROM identity hashes; its `hardwareValidated` flag is false.

## What is modeled

| Area | Source | Current model | Required host input / boundary |
|---|---|---|---|
| Call frame and dispatch | `frame.ts`, `dispatcher.ts` | Read far-call arguments, write an observed raw result, return with `RETFF`; unknown entries and missing handlers fail closed. | Caller supplies a handler map. The dispatcher does not implement the listed functions by itself. |
| SD and FAT file services | `sd.mjs`, `sd-abi.ts`, `fat-directory.mjs`, `file-modes.mjs` | Selected card initialization, sector transfer, FAT16 directory/file operations and observed open modes. | Requires an injected virtual SD/block device and guest memory. It is not a card controller or full filesystem specification. |
| MP3 service boundary | `audio.mjs`, `mpeg.mjs` | Selected Start/Process/Status/Stop behavior, MPEG frame detection, guest callback/block checks and independent output verification. | Requires storage plus block and complete-output verifiers. Native HFD/Huffman/PCM decoding and DAC timing are not implemented. |
| WAV playback | `wav.mjs` | Selected WAV/IMA-ADPCM playback state and guest output callbacks. | Requires a private guest file handle and injected init/stop callback behavior. No native DAC or physical timing model. |
| Recording | `recording.mjs`, `recording-ima.mjs` | Selected ADC FIFO/ISR bridge, IMA-ADPCM encoding and WAV file output. | Requires guest memory, file operations and interrupt input. Silicon ADC accuracy and timing are not modeled. |
| Optical input/output | `optical.mjs` | Selected ROM helper calls at a decoded-frame boundary, queued four-word frames and an optional compatible peer response. | Requires initialized GPIO and a logical peer. It does not model wire-level signaling or bit timing. |
| Delay | `delay.mjs`, `service-delay.mjs` | Selected delay-call instruction behavior and watchdog-refresh accounting. | Instruction counts are not wall-clock or cycle-accurate timing. |

The remaining helpers parse FAT directory entries and names; they are not independent ROM services.

## Coverage limits

`services.ts` is a curated table of 34 named entry points, not a complete ROM symbol/API list. `sd-abi.ts` separately records 40 storage-related entry descriptions; recording an address and argument width does **not** mean an HLE exists for it. The original ROM contains many internal routines and call paths outside these tables.

The dispatcher only invokes handlers explicitly supplied by its caller. For example, the MMC-v2 service HLE in `inkwing-platform` does not register every entry in `services.ts`; `audio.dacIsr`, `file.error`, `file.seek` and `optical.read64` are not registered in that handler map. Other runtime paths may implement selected behavior through separate hooks, so coverage must always be stated for a named runtime/profile.

HLE pass-through means a particular modeled call returned under its injected conditions. It does not prove complete MMC firmware behavior, arbitrary-ROM compatibility, native codec output, chip timing or physical-device behavior. Unsupported calls must remain visible and fail closed.

## Use from the teaching site

The `learn/` site currently uses the compiler, source reference evaluator and isolated S9KE CPU fixture. It does not load this HLE layer. A ROM-call lesson would need a separately labeled mock/HLE fixture; it must not imply that the original ROM is running.
