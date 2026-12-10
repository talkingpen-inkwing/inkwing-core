/* Opt-in accelerator for one exact seven-instruction ROM loop.
 * Include after s9ke.c, in the same translation unit. This does not replace the
 * Delay ABI or alter the firmware. The function prologue, outer loop, epilogue
 * and return still execute through s9_step(). See README.md for the contract.
 */
#ifndef S9_DELAY_ACCEL_INCLUDED
#define S9_DELAY_ACCEL_INCLUDED

static uint64_t delay_skipped_steps,delay_equivalent_wdt_writes;
static uint32_t delay_accel_chunks;
static const uint16_t delay_loop_words[7]={0xe6a9,0xcece,0xe2a9,0xffff,0xffff,0xe804,0x91f9};

void s9_delay_accel_reset_stats(void){
 delay_skipped_steps=delay_equivalent_wdt_writes=0;delay_accel_chunks=0;
}
uint32_t s9_delay_accel_stat(uint32_t field){
 switch(field){
 case 0:return delay_accel_chunks;
 case 1:return (uint32_t)delay_skipped_steps;
 case 2:return (uint32_t)(delay_skipped_steps>>32);
 case 3:return (uint32_t)delay_equivalent_wdt_writes;
 case 4:return (uint32_t)(delay_equivalent_wdt_writes>>32);
 default:return 0;
 }
}

/* Returns the number of logically executed instructions, or zero (fall back).
 * budget is a logical instruction budget, not a wall-clock duration. The caller
 * must stop the safe window before any interrupt, DMA, ADC, watchdog or host
 * event that can change this loop's visible state. Watchdog writes are counted
 * but not individually delivered to arbitrary callbacks.
 */
uint32_t s9_try_delay_inner_accel(uint32_t budget,uint32_t contract){
 const uint32_t entry=0x28b6cbu,after=0x28b6d2u,romoff=(entry-0x280000u)*2u;
 if(status||v62_loop_active()||pc!=entry||budget<7u||contract!=S9_DELAY_REQUIRED_CONTRACT)return 0;
 if(features&S9_STRICT_PERIPHERALS)return 0;
 if(!r[0]||r[0]>6000u)return 0;
 if(io[0x26]&0x8000u)return 0; /* Never cross an active ADC period. */
 if((io[0x20]&0x8000u)&&((io[0x20]&io[0x21]&0x7fffu)||(io[0x32]&io[0x33]&0x7fffu)))return 0;
 if(break_pc>=entry&&break_pc<after)return 0;
 if(sizes[2]<romoff+14u)return 0;
 for(uint32_t i=0;i<7u;i++)if(le16(romhi+romoff+2u*i)!=delay_loop_words[i])return 0;

 uint32_t iterations=budget/7u;if(iterations>r[0])iterations=r[0];
 const uint32_t logical=iterations*7u,before_steps=steps,before_trace=trace_count;
 const uint16_t start_x0=r[0],start_r0=r[2],start_ssf=io[0],wdt=io[0x29];
 const uint16_t result_r0=wdt|0x4000u,ssf_base=start_ssf&~(ZF|NF|CF|AV);
 const uint16_t bit_ssf=ssf_base|(result_r0&0x8000u?NF:0u);
 /* Preserve the exact retained trace window, including per-opcode BEFORE
  * values. Earlier overwritten records need not be materialized. */
 if(features&S9_TRACE_ENABLE){
  const uint32_t begin=logical>TRACE_CAP?logical-TRACE_CAP:0u;
  for(uint32_t j=begin;j<logical;j++){
   const uint32_t iteration=j/7u,phase=j%7u;
   uint16_t trace_r0=iteration?result_r0:start_r0,trace_ssf;
   if(phase==1u)trace_r0=iteration?result_r0:wdt;
   else if(phase>=2u)trace_r0=result_r0;
   if(phase<=1u)trace_ssf=iteration?(uint16_t)(ssf_base|CF):start_ssf;
   else if(phase<=5u)trace_ssf=bit_ssf;
   else trace_ssf=ssf_base|CF|((uint32_t)start_x0==iteration+1u?ZF:0u);
   uint32_t *t=trace[(before_trace+j)%TRACE_CAP];
   t[0]=before_steps+j;t[1]=entry+phase;t[2]=delay_loop_words[phase];
   t[3]=trace_ssf;t[4]=trace_r0;t[5]=r[3];
  }
  trace_count+=logical;
 }
 r[0]=(uint16_t)(start_x0-iterations);r[2]=result_r0;
 io[0x29]=result_r0;io[0]=ssf_base|CF|(r[0]?0u:ZF);
 io_reads+=iterations;io_writes+=iterations;
 steps+=logical;last_pc=entry+6u;last_op=delay_loop_words[6];
 pc=r[0]?entry:after;
 delay_accel_chunks++;delay_skipped_steps+=logical;delay_equivalent_wdt_writes+=iterations;
 return logical;
}

/* Existing s9_run remains unchanged. A caller must explicitly select this
 * exported runner after establishing the contract, and publish skip statistics.
 */
uint32_t s9_run_delay_accel(uint32_t budget,uint32_t contract){
 const uint32_t before=steps;
 while((uint32_t)(steps-before)<budget&&!status){
  const uint32_t remaining=budget-(uint32_t)(steps-before);
  if(!s9_try_delay_inner_accel(remaining,contract))s9_step();
 }
 return (uint32_t)(steps-before);
}
#endif
