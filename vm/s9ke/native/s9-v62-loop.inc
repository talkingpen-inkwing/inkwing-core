/* SN95303 v62 Do/Loop, measured by the USB ISA suite and lifecycle fragments.
 * The slots below are interpreter state. Stack ownership, return checks and
 * address fences bound unmeasured control flow; they are not chip registers.
 * Include after the core's pc/io/status declarations and fail().
 */
static struct {
 uint32_t body, end, resume_pc, closed_step;
 uint16_t owner_sp, resume_sp;
 uint8_t remaining, suspended, loaded_count, closed;
} v62_loop[2];

static void v62_loop_reset(void){
 v62_loop[0].remaining=v62_loop[1].remaining=0;
 v62_loop[0].closed=v62_loop[1].closed=0;
}

static int v62_loop_active(void){
 return v62_loop[0].remaining || v62_loop[1].remaining;
}

/* Host PC changes also serve as interrupt entry in some VM adapters. */
static int v62_loop_guard_transfer(uint32_t at){
 if(!v62_loop_active())return 0;
 fail(S9_UNSUPPORTED,at);
 return 1;
}

static void v62_loop_do(unsigned slot,unsigned count){
 if(v62_loop[0].suspended && v62_loop[0].remaining)goto unsupported;
 if(v62_loop[1].suspended && v62_loop[1].remaining)goto unsupported;
 if((pc^last_pc)>>16)goto unsupported;
 /* Only adjacent same-frame Do0 replacement has a physical capture. */
 if(v62_loop[slot].remaining &&
    (slot!=0 || last_pc!=v62_loop[slot].body ||
     v62_loop[slot].end!=UINT32_MAX || io[0x18]!=v62_loop[slot].owner_sp))
  goto unsupported;
 /* Real Do0/Do1 captures: immediately rearming a just-closed slot
  * reuses its loaded count. A single intervening NOP reloads normally. */
 uint8_t loaded=(uint8_t)(count+1u);
 if(v62_loop[slot].closed && steps==v62_loop[slot].closed_step+1u &&
    last_pc==v62_loop[slot].end+1u && io[0x18]==v62_loop[slot].owner_sp)
  loaded=v62_loop[slot].loaded_count;
 v62_loop[slot].body=pc;
 v62_loop[slot].end=UINT32_MAX;
 v62_loop[slot].owner_sp=io[0x18];
 v62_loop[slot].remaining=v62_loop[slot].loaded_count=loaded;
 v62_loop[slot].closed=0;
 v62_loop[slot].suspended=0;
 return;
unsupported:
 fail(S9_UNSUPPORTED,last_pc);
}

static void v62_loop_end(unsigned slot){
 if(!v62_loop[slot].remaining || v62_loop[slot].suspended ||
    io[0x18]!=v62_loop[slot].owner_sp ||
    (v62_loop[slot].end!=UINT32_MAX && last_pc!=v62_loop[slot].end)){
  fail(S9_UNSUPPORTED,last_pc);
  return;
 }
 v62_loop[slot].end=last_pc;
 if(--v62_loop[slot].remaining)pc=v62_loop[slot].body;
 else{
  v62_loop[slot].closed=1;
  v62_loop[slot].closed_step=steps;
 }
}

/* A balanced guest call borrows no loop state. Resume a caller's slots only
 * through its exact return frame. A callee cannot arm or use a suspended slot.
 */
static void v62_loop_call(uint16_t caller_sp,uint32_t return_pc){
 for(unsigned i=0;i<2;i++)if(v62_loop[i].remaining && !v62_loop[i].suspended){
  v62_loop[i].resume_pc=return_pc;
  v62_loop[i].resume_sp=caller_sp;
  v62_loop[i].suspended=1;
 }
}

static void v62_loop_return(void){
 for(unsigned i=0;i<2;i++)if(v62_loop[i].remaining){
  if(v62_loop[i].suspended){
   if(io[0x18]>v62_loop[i].resume_sp)continue; /* deeper callee */
   if(io[0x18]!=v62_loop[i].resume_sp || pc!=v62_loop[i].resume_pc){
    fail(S9_UNSUPPORTED,last_pc);
    return;
   }
   v62_loop[i].suspended=0;
  }else{
   if(io[0x18]>=v62_loop[i].owner_sp){
    fail(S9_UNSUPPORTED,last_pc);
    return;
   }
   /* A returned-from slot cannot be resumed; a new Do can arm it. */
   v62_loop[i].remaining=0;
  }
 }
}

static void v62_loop_check_pc(void){
 for(unsigned i=0;i<2;i++)if(v62_loop[i].remaining && !v62_loop[i].suspended){
  if(((pc^v62_loop[i].body)>>16) || pc<v62_loop[i].body || pc>v62_loop[i].end){
   fail(S9_UNSUPPORTED,last_pc);
   return;
  }
 }
}
