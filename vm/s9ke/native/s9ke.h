/* S9KE research interpreter. CPU semantics are documented in README.md. */
#ifndef S9KE_H
#define S9KE_H
#include <stdint.h>
/* All addresses supplied to read/write and PC are 16-bit WORD addresses. */
enum { S9_PROGRAM=0, S9_RAM=1, S9_IO=2 };
enum { S9_SPI=0, S9_ROM_LOW=1, S9_ROM_HIGH=2 };
enum { S9_OK=0, S9_UNKNOWN_OPCODE=1, S9_FETCH_FAULT=2, S9_MEMORY_FAULT=3,
       S9_UNSUPPORTED=4, S9_BREAKPOINT=5, S9_BAD_IMAGE=6 };
enum { S9_PC=0, S9_STATUS=1, S9_STEPS=2, S9_LAST_PC=3, S9_LAST_OP=4,
       S9_FAULT_ADDR=5, S9_IO_READS=6, S9_IO_WRITES=7, S9_DMA_COUNT=8,
       S9_PCM_COUNT=9, S9_TRACE_COUNT=10, S9_FEATURES=11, S9_BREAK_PC=12,
       S9_LAST_GROUP=13, S9_ACTIVE_GROUPS=14, S9_ROM_AUDIT_MASK=15,
       S9_R0_FIELD=16, /* 16..23: X0 X1 R0 R1 Y0 Y1 MR0 MR1 */
       S9_SAR_VALUE=24, /* explicit synthetic raw ADC sample */
       S9_EVENT_COUNT=25 };
/* Research options. They expose assumptions instead of silently changing ISA. */
enum { S9_SHORT_CALL_BANK=1u, S9_STRICT_PERIPHERALS=2u,
       S9_ALLOW_DSP=4u, S9_TRACE_ENABLE=8u, S9_SIGNED_BRANCH_XOR_OVERFLOW=16u, S9_SAR_STUB=32u };
/* Trace records are six uint32 words: step, pc, opcode, SSF, R0, R1. */
void s9_reset(uint32_t pc);
uint8_t *s9_blob_ptr(uint32_t kind);
uint32_t s9_blob_cap(uint32_t kind);
uint32_t s9_blob_commit(uint32_t kind,uint32_t bytes);
uint32_t s9_get(uint32_t field);
void s9_set(uint32_t field,uint32_t value);
uint32_t s9_read(uint32_t space,uint32_t address);
void s9_write(uint32_t space,uint32_t address,uint32_t value);
uint32_t s9_step(void);
uint32_t s9_run(uint32_t budget);
/* Optional exact-loop summary. The host must establish all three conditions;
 * no contract (0) falls back to the original interpreter. Logical instruction
 * and IO/trace counts are preserved; skipped instructions are reported apart. */
enum { S9_DELAY_STABLE_WDT_LATCH=1u, S9_DELAY_NO_ASYNC_EVENT=2u,
       S9_DELAY_SKIPPABLE_HOOKS=4u, S9_DELAY_REQUIRED_CONTRACT=7u };
uint32_t s9_try_delay_inner_accel(uint32_t budget,uint32_t contract);
uint32_t s9_run_delay_accel(uint32_t budget,uint32_t contract);
void s9_delay_accel_reset_stats(void);
/* fields: 0 chunks, 1/2 skipped logical steps lo/hi, 3/4 WDT writes lo/hi */
uint32_t s9_delay_accel_stat(uint32_t field);
uint32_t s9_load_group(uint32_t group);
uint32_t s9_trace_ptr(void);
uint32_t s9_trace_capacity(void);
uint32_t s9_trace_get(uint32_t chronological_index,uint32_t field);
uint32_t s9_pcm_ptr(void);
uint32_t s9_pcm_capacity(void);
int32_t s9_pcm_get(uint32_t index);
uint32_t s9_pcm_meta(uint32_t index,uint32_t field); /* step, PC, channel */
uint32_t s9_event_get(uint32_t index,uint32_t field); /* step, PC, kind, addr, value, aux0..2 */
uint32_t s9_event_capacity(void);
/* Check before a host IRQ changes PC, stack, or GIE. Sets S9_UNSUPPORTED
 * and returns 1 if the unqualified IRQ/loop interaction would be reached. */
uint32_t s9_v62_loop_guard_irq(void);
void s9_clear_status(void);
/* Access callbacks can model MMIO rather than patch firmware. Return 1 if handled. */
typedef int (*s9_read_hook)(uint32_t space,uint32_t addr,uint16_t *value);
typedef int (*s9_write_hook)(uint32_t space,uint32_t addr,uint16_t value);
void s9_set_hooks(s9_read_hook read_hook,s9_write_hook write_hook);
#endif
