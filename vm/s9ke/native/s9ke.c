/*
 * Standalone S9KE research interpreter, 2026.
 * Opcode encoding cross-checked against jindroush/albituzka dissector.py
 * (MPL-2.0) and SN95302FG/SN95303FG Programming Guide v1.00.
 * Implemented independently; intentionally traps undocumented encodings.
 * This is an instruction interpreter, not a cycle-accurate SoC simulation.
 */
#include "s9ke.h"
#define SPI_CAP (8u*1024u*1024u)
#define TRACE_CAP 4096u
#define PCM_CAP 65536u
#define EVENT_CAP 1024u
#define ZF 1u
#define NF 2u
#define CF 4u
#define AV 8u
#define MV 16u
#define IV 32u
static uint8_t spi[SPI_CAP],romlo[32768],romhi[98304];
static uint32_t sizes[3];
static uint16_t ram[65536],pram[16384],io[128],r[8];
static uint8_t pram_valid[16384];
static uint32_t trace[TRACE_CAP][6];
static int16_t pcm[PCM_CAP];
static uint32_t pcm_info[PCM_CAP][3];
static uint32_t events[EVENT_CAP][8],event_count;
static uint32_t pc,status,steps,last_pc,last_op,fault_addr;
static uint32_t io_reads,io_writes,dmas,pcm_count,trace_count;
static uint32_t features=S9_TRACE_ENABLE,break_pc=0xffffffffu;
static uint32_t last_group=0xffffffffu,active_groups,rom_audit_mask;
static uint16_t sar_value=0xb000; /* explicit 704/1023 test fixture, not measured hardware */
static s9_read_hook onread;
static s9_write_hook onwrite;
static const uint8_t idxreg[4]={2,3,0x13,0x14};
static const uint8_t bankreg[4]={0x0e,0x0f,0x1a,0x1b};
static const uint8_t yreg[4]={4,5,2,3};
static void fail(uint32_t why,uint32_t addr){if(!status){status=why;fault_addr=addr;}}
#include "s9-v62-loop.inc"
static void event(uint32_t kind,uint32_t addr,uint32_t value,uint32_t a,uint32_t b,uint32_t c){
 uint32_t *e=events[event_count++%EVENT_CAP];e[0]=steps;e[1]=last_pc;e[2]=kind;e[3]=addr;e[4]=value;e[5]=a;e[6]=b;e[7]=c;
}
static uint16_t le16(const uint8_t *p){return (uint16_t)(p[0]|((uint16_t)p[1]<<8));}
static uint32_t le32(const uint8_t *p){return le16(p)|((uint32_t)le16(p+2)<<16);}
static void zero(void *p,uint32_t n){uint8_t *b=p;while(n--)*b++=0;}
static uint32_t shared_limit(void){static const uint16_t n[4]={0x2000,0x1000,0x3000,0};return n[io[0x7c]&3];}
static uint16_t program_read(uint32_t addr,int fetch){
 uint16_t hooked;
 addr &= 0xffffffu;
 if(onread && onread(S9_PROGRAM,addr,&hooked))return hooked;
 if(addr<0x4000 && addr*2+1<sizes[1]) return le16(romlo+addr*2);
 if(addr>=0x4000 && addr<0x8000){
  if(fetch && !pram_valid[addr-0x4000]){fail(S9_FETCH_FAULT,addr);return 0;}
  return pram[addr-0x4000];
 }
 if(addr>=0x280000 && addr<0x28c000 && (addr-0x280000)*2+1<sizes[2])return le16(romhi+(addr-0x280000)*2);
 if(addr>=0x400000 && (addr-0x400000)*2+1<sizes[0])return le16(spi+(addr-0x400000)*2);
 /* The bank-0 alias and bank-0x20 mapping share the configurable RAM. */
 if(addr>=0x8000 && addr<0x8000+shared_limit())return ram[0x1000+addr-0x8000];
 if(addr>=0x200000 && addr<0x200000+shared_limit())return ram[0x1000+addr-0x200000];
 fail(fetch?S9_FETCH_FAULT:S9_MEMORY_FAULT,addr);return 0;
}
static void program_write(uint32_t addr,uint16_t v){
 if(addr>=0x4000 && addr<0x8000){pram[addr-0x4000]=v;pram_valid[addr-0x4000]=1;return;}
 if(addr>=0x8000 && addr<0x8000+shared_limit()){ram[0x1000+addr-0x8000]=v;return;}
 if(addr>=0x200000 && addr<0x200000+shared_limit()){ram[0x1000+addr-0x200000]=v;return;}
 fail(S9_MEMORY_FAULT,addr);
}
static int writable_program_range(uint32_t dst,uint32_t n);
static uint16_t ram_read(uint32_t addr);
static void ram_write(uint32_t addr,uint16_t v);
static uint16_t io_read(uint32_t a){
 uint16_t v=0;a&=127;io_reads++;
 if(onread && onread(S9_IO,a,&v))return v;
 if(a==0x15)return (uint16_t)(pc>>16);
 if(a==0x16)return (uint16_t)pc;
 if(a==0x19)return (io[a]&0xffu)|((io[a]&0x80u)?0xff00u:0); /* MR2 is an 8-bit signed lane. */
 /* Masked board peripherals: idle ADC/DAC queues, no IRQ/OID input. */
 if(a==0x26 || a==0x4b)return 0x0200;
 if((features&S9_STRICT_PERIPHERALS) && a>=0x20 && a!=0x3a && a!=0x3b && a!=0x3c && a!=0x3e && a!=0x3f && a!=0x7c){fail(S9_UNSUPPORTED,0x1000000u+a);}
 return io[a];
}
static void io_write(uint32_t a,uint16_t v){
 a&=127;io_writes++;
 if(onwrite && onwrite(S9_IO,a,v))return;
 if((a==0x15 || a==0x16) && v62_loop_guard_transfer(last_pc))return;
 if(a==0x15){pc=((uint32_t)(v&255)<<16)|(pc&65535);return;}
 if(a==0x16){pc=(pc&0xff0000u)|v;return;}
 if(a==0x3a){io[a]=(uint16_t)((v<<8)|(v>>8));return;}
 if(a==0x23){io[0x21]&=(uint16_t)~v;io[a]=0;return;}
 if(a==0x35){io[0x33]&=(uint16_t)~v;io[a]=0;return;}
 if(a==0x55 || a==0x56){uint32_t at=pcm_count%PCM_CAP;pcm[at]=(int16_t)v;pcm_info[at][0]=steps;pcm_info[at][1]=last_pc;pcm_info[at][2]=a-0x55;pcm_count++;}
 io[a]=v;
 if(a==0x7e && (features&S9_SAR_STUB) && (v&0x8001)==0x8001){
  /* Guide p105-106: ADR is left-aligned; VALID and INTRQ2.SAR signal completion. */
  io[0x7f]=sar_value&((v&0x4000)?0xffc0:0xff00);
  io[0x7e]|=2;
  if(v&8)io[0x7e]&=~1u;
  io[0x33]|=0x100;
  event(4,0x7e,v,io[0x7f],io[0x7e],io[0x33]);
 }
 if((features&S9_STRICT_PERIPHERALS) && a>=0x20 && a!=0x3a && a!=0x3b && a!=0x3c && a!=0x3e && a!=0x3f && a!=0x7c)fail(S9_UNSUPPORTED,0x1000000u+a);
}
static uint16_t ram_read(uint32_t a){
 uint16_t v;
 if(onread && onread(S9_RAM,a,&v))return v;
 if(a>=65536){fail(S9_MEMORY_FAULT,a);return 0;}
 if(a>=0xf203 && a<=0xf205){event(6,a,0,0,0,0);fail(S9_UNSUPPORTED,a);return 0;}
 if(a>=0xe000){
  io_reads++;
  if(features&S9_STRICT_PERIPHERALS)fail(S9_UNSUPPORTED,a);
 }
 return ram[a];
}
static void dma1(void){
 /* Corrected ROM 0x161/0x176 writes count-1 and strips program bank 0x40. */
 uint32_t src=((ram[0xfe27]&255u)<<16)|ram[0xfe28];
 uint32_t dst=((ram[0xfe29]&255u)<<16)|ram[0xfe2a];
 uint32_t n=(ram[0xfe2b]&0x1fff)+1;
 if((uint64_t)src*2+(uint64_t)n*2>sizes[0] || !writable_program_range(dst,n)){fail(S9_MEMORY_FAULT,src);return;}
 for(uint32_t i=0;i<n;i++)program_write(dst+i,le16(spi+(src+i)*2));
 if(!status){ram[0xfe2c]&=~1u;dmas++;event(1,0xfe2c,1,src,dst,n);}
}

static void dma2(void){
 /* Physical v62 low-WRAM probe: F133=4 transfers five words. */
 uint32_t n=(((ram[0xf134]&3u)<<16)|ram[0xf133])+1u,src=ram[0xf132],dst=ram[0xf135];
 if(n>0x4000){fail(S9_UNSUPPORTED,0xf134);return;}
 for(uint32_t i=0;i<n && !status;i++)program_write(dst+i,ram_read(src+i));
 if(!status){uint16_t ctrl=ram[0xf134];ram[0xf134]&=~0x8000u;dmas++;event(2,0xf134,ctrl,src,dst,n);}
}
static void dma3(void){
 /* ROM 0x289a59 supplies SPI WORD offset and writes requested_count - 1. */
 uint32_t ctrl=ram[0xf123],src=((ram[0xf127]&255u)<<16)|ram[0xf128];
 uint32_t dst=ram[0xf121]+((ctrl&0x100)?0x1000u:0u);
 uint32_t n=(((ctrl&3u)<<16)|ram[0xf122])+1u;
 if((uint64_t)src*2+(uint64_t)n*2>sizes[0] || dst>=0x4000 || (uint64_t)dst+n>0x4000){fail(S9_MEMORY_FAULT,src);return;}
 for(uint32_t i=0;i<n;i++)ram[dst+i]=le16(spi+(src+i)*2);
 ram[0xf123]&=~0x8000u;dmas++;event(3,0xf123,ctrl,src,dst,n);
}
static void ram_write(uint32_t a,uint16_t v){
 if(onwrite && onwrite(S9_RAM,a,v))return;
 if(a>=65536){fail(S9_MEMORY_FAULT,a);return;}
 uint16_t old=ram[a];ram[a]=v;
 /* HFD is a required codec engine, never an all-zero peripheral stub. */
 if((a==0xf200 && (old&0x20) && !(v&0x20)) || ((a==0xf10e || a==0xf111) && (v&0x8000))){event(5,a,v,old,ram[0xf10c],ram[0xf10d]);fail(S9_UNSUPPORTED,a);return;}
 if(a>=0xe000){
  io_writes++;
  if(a==0xfe2c && (v&1)){dma1();return;}
  if(a==0xf123 && (v&0x8000)){dma3();return;}
  if(a==0xf134 && (v&0x8000)){dma2();return;}
  if((features&S9_STRICT_PERIPHERALS) && !(a>=0xfe27&&a<=0xfe2c) && !(a>=0xf132&&a<=0xf135))fail(S9_UNSUPPORTED,a);
 }
}
enum indirect_access { INDIRECT_DM, INDIRECT_ROM, INDIRECT_PARALLEL };
static uint32_t indirect_addr(unsigned idx,enum indirect_access access){
 uint32_t bank=access==INDIRECT_ROM?io[bankreg[idx]]:(idx<2?io[0x1c+idx]:0);
 return ((bank&255u)<<16)|io[idxreg[idx]];
}
static void modify_index(unsigned idx,unsigned mod,enum indirect_access access){
 uint32_t old=io[idxreg[idx]];
 /* Guide p24 and v62 DM captures: M2 is a literal +1 postmodify. */
 int32_t delta=access==INDIRECT_DM && mod==2?1:(int16_t)io[4+(idx&1)*4+mod];
 int32_t sum=(int32_t)old+delta;
 io[idxreg[idx]]=(uint16_t)sum;
 if(sum<0 || sum>65535)io[0]|=IV;else io[0]&=~IV;
 if(access==INDIRECT_ROM && idx==2 && (sum<0 || sum>65535))io[bankreg[idx]]=(uint16_t)((io[bankreg[idx]]+(sum<0?-1:1))&255);
}
static uint16_t indirect_read(unsigned idx,unsigned mod,enum indirect_access access){
 uint32_t addr=indirect_addr(idx,access);
 uint16_t v=access==INDIRECT_ROM?program_read(addr,0):ram_read(addr);
 if(!status)modify_index(idx,mod,access);
 return v;
}
static void indirect_write(unsigned idx,unsigned mod,uint16_t v,enum indirect_access access){ram_write(indirect_addr(idx,access),v);if(!status)modify_index(idx,mod,access);}
static void push(uint16_t v){ram_write(io[0x18],v);if(!status)io[0x18]++;}
static uint16_t pop(void){uint16_t next=io[0x18]-1,v=ram_read(next);if(!status)io[0x18]=next;return v;}
static void setreg(unsigned index,uint16_t v){if(!status)r[index]=v;}
static void flags_alu(uint16_t v,int carry,int overflow){
 io[0]=(uint16_t)((io[0]&~(ZF|NF|CF|AV))|(v==0?ZF:0)|(v&0x8000?NF:0)|(carry?CF:0)|(overflow?AV:0));
}
static uint16_t arithmetic(uint16_t a,uint16_t b,unsigned op){
 uint32_t wide;int carry=0,ov=0;int ci=!!(io[0]&CF);int32_t signed_wide;
 switch(op){
 case 0:wide=(uint32_t)a+1;signed_wide=(int16_t)a+1;break;
 case 1:wide=(uint32_t)a-1;signed_wide=(int16_t)a-1;carry=a>=1;goto sub;
 case 2:wide=(uint32_t)a+b;signed_wide=(int16_t)a+(int16_t)b;break;
 case 3:wide=(uint32_t)a+b+ci;signed_wide=(int16_t)a+(int16_t)b+ci;break;
 case 4:wide=(uint32_t)a-b;signed_wide=(int16_t)a-(int16_t)b;carry=a>=b;goto sub;
 case 5:wide=(uint32_t)a-b+ci-1;signed_wide=(int16_t)a-(int16_t)b+ci-1;carry=(uint32_t)a>=(uint32_t)b+1-ci;goto sub;
 case 6:wide=(uint32_t)b-a;signed_wide=(int16_t)b-(int16_t)a;carry=b>=a;goto sub;
 default:wide=(uint32_t)b-a+ci-1;signed_wide=(int16_t)b-(int16_t)a+ci-1;carry=(uint32_t)b>=(uint32_t)a+1-ci;goto sub;
 }
 carry=wide>65535;
 sub:ov=signed_wide>32767 || signed_wide<-32768;
 uint16_t out=(uint16_t)wide;
 /* Guide p31: overflow & CF=0 => 0x7fff; overflow & CF=1 => 0x8000. */
 if(ov && (io[0x17]&0x4000))out=carry?0x8000:0x7fff;
 flags_alu(out,carry,ov);return out;
}
static int condition(unsigned c){
 uint16_t f=io[0];int neg=!!(f&NF);
 /* v62 JLT uses sign XOR arithmetic overflow. The research feature still
  * selects that rule for the other signed branch conditions. */
 if(c==4 || (features&S9_SIGNED_BRANCH_XOR_OVERFLOW))neg^=!!(f&AV);
 switch(c){case 0:return !!(f&ZF);case 1:return !(f&ZF);case 2:return !neg&&!(f&ZF);case 3:return !neg;
 case 4:return neg;case 5:return neg||!!(f&ZF);case 6:return !!(f&AV);case 7:return !(f&AV);
 case 8:return !!(f&CF);case 9:return !(f&CF);case 10:return !!(r[6]&0x8000);case 11:return !(r[6]&0x8000);
 case 12:return !!(f&MV);case 13:return !(f&MV);case 14:return !!(f&IV);default:fail(S9_UNSUPPORTED,last_pc);return 0;}
}
static uint16_t shift_value(uint16_t v,unsigned type,unsigned n,int immediate){
 if(type==0){fail(S9_UNSUPPORTED,last_pc);return v;} /* undocumented sign-extension form */
 if(n>16)n=16;
 if(!n){io[0x3f]=0;flags_alu(v,!!(io[0]&CF),0);return v;}
 uint32_t out,ext;int carry=0,ov=0;
 if(type==1){out=(uint32_t)v<<n;ext=out>>16;carry=(out>>16)&1;
  /* v62 captures for immediate SL by 1 and 8 do not set AV from signed range. */
  if(!immediate || (n!=1 && n!=8)){
   int32_t sv=(int32_t)(int16_t)v*(int32_t)(1u<<n);ov=sv>32767||sv<-32768;
  }
 }else{
  ext=((uint32_t)v<<(16-n))&0xffff;carry=(v>>(n-1))&1;
  if(type==2)out=(uint16_t)((int16_t)v>>n);else out=v>>n;
 }
 io[0x3f]=(uint16_t)ext;flags_alu((uint16_t)out,carry,ov);return (uint16_t)out;
}
static void mac(uint16_t op){
 if(!(features&S9_ALLOW_DSP)){fail(S9_UNSUPPORTED,last_pc);return;}
 unsigned mode=(op>>8)&7;if((mode&3)==3){fail(S9_UNKNOWN_OPCODE,last_pc);return;}
 unsigned dual=0;
 if(io[0x17]&0x2000){
  if(io[0x17]!=0x2000){fail(S9_UNSUPPORTED,last_pc);return;}
  switch(op){
  case 0xf000:case 0xf001:case 0xf100:case 0xf200:break;
  case 0xf080:case 0xf580:
   /* v62 USB captures qualify two low-WRAM pairs and unit linear steps.
    * Both lanes receive the Iy2 word here; other address pairs are unmeasured. */
   if(io[0x1e]<0x0d20 || io[0x1e]>0x0d21 || io[0x1f]!=io[0x1e]+4 ||
      io[0x2c]!=1 || io[0x2e]!=1){fail(S9_UNSUPPORTED,last_pc);return;}
   dual=1;break;
  default:fail(S9_UNSUPPORTED,last_pc);return;
  }
 }
 int64_t p=(int64_t)(int16_t)r[(op>>1)&1]*(int16_t)r[4+(op&1)];
 if(mode&4)p*=2;
 int64_t acc=((int64_t)(int8_t)io[0x19]*4294967296LL)|((uint32_t)r[7]<<16)|r[6];
 int64_t val=(mode&3)==0?p:(mode&3)==1?acc+p:acc-p;
 uint16_t next=0;
 if(dual){next=ram_read(io[0x1f]);if(status)return;}
 int ov=val>0x7fffffffLL || val<(-0x7fffffffLL-1);
 if(ov)io[0]|=MV;else io[0]&=~MV;
 if(ov && (io[0x17]&0x8000))val=val<0?(-0x7fffffffLL-1):0x7fffffffLL;
 r[6]=(uint16_t)val;r[7]=(uint16_t)(val>>16);io[0x19]=(uint16_t)((val>>32)&255);
 if(dual){r[0]=r[4]=next;io[0x1e]++;io[0x1f]++;}
 else if(op&0x80){static const uint8_t dr[4]={0,1,4,5};r[dr[(op>>2)&3]]=indirect_read((op>>6)&1,(op>>4)&3,INDIRECT_PARALLEL);}
}
void s9_reset(uint32_t entry){
 s9_delay_accel_reset_stats();v62_loop_reset();
 zero(ram,sizeof(ram));zero(pram,sizeof(pram));zero(pram_valid,sizeof(pram_valid));zero(io,sizeof(io));zero(r,sizeof(r));
 pc=entry&0xffffffu;status=steps=last_pc=last_op=fault_addr=0;
 io_reads=io_writes=dmas=pcm_count=trace_count=active_groups=event_count=0;last_group=0xffffffffu;
 io[1]=2;io[6]=io[10]=1;io[7]=io[11]=0xffff;io[0x18]=0x100;io[0x3b]=0x200;io[0x7c]=0x22;
 io[0x24]=0x20;io[0x26]=io[0x4b]=0x200;io[0x29]=0x8000;io[0x67]=0x0fff;
 io[0x69]=io[0x6b]=io[0x6d]=io[0x6f]=io[0x77]=io[0x7b]=0xffff;io[0x75]=0xf800;io[0x79]=0x0fff;
 io[0x10]=io[0x11]=io[0x12]=0x700;
 features=S9_TRACE_ENABLE;break_pc=0xffffffffu;
}
uint8_t *s9_blob_ptr(uint32_t kind){return kind==0?spi:kind==1?romlo:kind==2?romhi:0;}
uint32_t s9_blob_cap(uint32_t kind){return kind==0?SPI_CAP:kind==1?sizeof(romlo):kind==2?sizeof(romhi):0;}
uint32_t s9_blob_commit(uint32_t kind,uint32_t bytes){
 if(kind>2){fail(S9_BAD_IMAGE,kind);return 0;}
 /* A host may already have overwritten this bank before committing it. */
 sizes[kind]=0;
 if(bytes>s9_blob_cap(kind)||(bytes&1)){fail(S9_BAD_IMAGE,kind);return 0;}
 if(kind && bytes>=4096){
  uint8_t *b=s9_blob_ptr(kind);uint32_t blocks=bytes/512,matching=0;int nonuniform=0;
  for(uint32_t i=1;i<504;i++)if(b[i]!=b[0]){nonuniform=1;break;}
  for(uint32_t k=1;k<blocks;k++){
   uint32_t j;for(j=0;j<504;j++)if(b[k*512+j]!=b[(k-1)*512+j+8])break;
   if(j==504)matching++;
  }
  /* Observed dump error: every 256-word block advances only FOUR words. */
  if(nonuniform && matching==blocks-1){rom_audit_mask|=1u<<kind;fail(S9_BAD_IMAGE,kind);return 0;}
 }
 rom_audit_mask&=~(1u<<kind);sizes[kind]=bytes;return bytes;
}
uint32_t s9_read(uint32_t space,uint32_t addr){return space==S9_PROGRAM?program_read(addr,0):space==S9_RAM?ram_read(addr):space==S9_IO?io_read(addr):0;}
void s9_write(uint32_t space,uint32_t addr,uint32_t val){if(space==S9_PROGRAM)program_write(addr,(uint16_t)val);else if(space==S9_RAM)ram_write(addr,(uint16_t)val);else if(space==S9_IO)io_write(addr,(uint16_t)val);}
uint32_t s9_get(uint32_t f){
 if(f>=16&&f<24)return r[f-16];
 switch(f){case 0:return pc;case 1:return status;case 2:return steps;case 3:return last_pc;case 4:return last_op;case 5:return fault_addr;
 case 6:return io_reads;case 7:return io_writes;case 8:return dmas;case 9:return pcm_count;case 10:return trace_count;
 case 11:return features;case 12:return break_pc;case 13:return last_group;case 14:return active_groups;case 15:return rom_audit_mask;case 24:return sar_value;case 25:return event_count;default:return 0;}
}
void s9_set(uint32_t f,uint32_t v){if(f>=16&&f<24)r[f-16]=(uint16_t)v;else if(f==0){v&=0xffffffu;if(v==pc || !v62_loop_guard_transfer(pc))pc=v;}else if(f==11)features=v;else if(f==12)break_pc=v;else if(f==24)sar_value=(uint16_t)v;}
uint32_t s9_v62_loop_guard_irq(void){return (uint32_t)v62_loop_guard_transfer(pc);}
void s9_clear_status(void){status=0;fault_addr=0;}
void s9_set_hooks(s9_read_hook rd,s9_write_hook wr){onread=rd;onwrite=wr;}
static int writable_program_range(uint32_t dst,uint32_t n){
 uint64_t end=(uint64_t)dst+n;
 if(!n)return 0;
 if(dst>=0x4000 && end<=0x8000)return 1;
 if(dst>=0x8000 && end<=(uint64_t)0x8000+shared_limit())return 1;
 if(dst>=0x200000 && end<=(uint64_t)0x200000+shared_limit())return 1;
 return 0;
}
uint32_t s9_load_group(uint32_t group){
 if(status)return 0;
 if(sizes[0]<0x10a){fail(S9_BAD_IMAGE,0x108);return 0;}
 uint32_t count=le16(spi+0x108),loaded=0;
 if(0x10au+count*16u>sizes[0]){fail(S9_BAD_IMAGE,0x108);return 0;}
 /* Validate the entire group before changing any executable memory. */
 for(uint32_t i=0;i<count;i++){
  const uint8_t *e=spi+0x10a+i*16;
  if(le16(e)!=group)continue;
  uint32_t n=le16(e+2),src=le32(e+4),dst=le32(e+8),sum=0;
  if(src<0x400000 || (uint64_t)(src-0x400000)*2+(uint64_t)n*2>sizes[0]){fail(S9_BAD_IMAGE,src);return 0;}
  if(!writable_program_range(dst,n)){fail(S9_BAD_IMAGE,dst);return 0;}
  uint32_t off=(src-0x400000)*2;
  for(uint32_t j=0;j<n;j++)sum+=le16(spi+off+j*2);
  if(sum!=le32(e+12)){fail(S9_BAD_IMAGE,src);return 0;}
  loaded++;
 }
 if(!loaded){fail(S9_BAD_IMAGE,group);return 0;}
 for(uint32_t i=0;i<count;i++){
  const uint8_t *e=spi+0x10a+i*16;
  if(le16(e)!=group)continue;
  uint32_t n=le16(e+2),off=(le32(e+4)-0x400000)*2,dst=le32(e+8);
  for(uint32_t j=0;j<n;j++)program_write(dst+j,le16(spi+off+j*2));
 }
 last_group=group;active_groups++;return loaded;
}

uint32_t s9_step(void){
 if(status)return status;
 if(pc==break_pc){fail(S9_BREAKPOINT,pc);return status;}
 last_pc=pc;uint16_t w=program_read(pc,1);last_op=w;
 if(status)return status;
 if(features&S9_TRACE_ENABLE){uint32_t *t=trace[trace_count%TRACE_CAP];t[0]=steps;t[1]=pc;t[2]=w;t[3]=io[0];t[4]=r[2];t[5]=r[3];trace_count++;}
 pc=(pc+1)&0xffffffu;steps++;
 unsigned hi=w>>8,lo=w&255,reg=hi&7;
 if(w<0x8000){
  uint16_t sp=io[0x18];push((uint16_t)pc);
  if(!status && v62_loop_active())v62_loop_call(sp,pc);
  pc=((features&S9_SHORT_CALL_BANK)?(pc&0xff0000u):0)|(w&0x7fff);
 }
 else if((w&0xf000)==0x8000){int32_t off=(w&0x800)?(int32_t)(w&0xfff)-4096:(int32_t)(w&0xfff);pc=(pc+off)&0xffffffu;}
 else if((w&0xf000)==0x9000){if(condition((w>>8)&15))pc=(pc+(int8_t)lo)&0xffffffu;}
 else if((w&0xe000)==0xa000){uint32_t a=((uint32_t)(io[0x0d]&0xfe)<<8)|((w&0x800)>>3)|lo;if(w&0x1000)setreg(reg,ram_read(a));else ram_write(a,r[reg]);}
 else if((w&0xe000)==0xc000 && (w&0x1800)!=0x0800){
  unsigned mode=(w>>11)&3;uint16_t old=reg<6?r[reg]:io[reg-6+2];
  uint16_t v=mode==0?(old&255)|(lo<<8):mode==2?(old&0xff00)|lo:lo;
  if(reg<6)r[reg]=v;else io[reg-6+2]=v;
 }
 else if((w&0xf800)==0xc800){
  uint16_t x=r[(lo>>5)&3],y=r[yreg[lo&3]],out;
  if(!(lo&0x80)){out=arithmetic(x,y,(lo>>2)&7);indirect_write(hi&1,(hi>>1)&3,out,INDIRECT_PARALLEL);}
  else if(!(lo&4)){unsigned logic=(lo>>3)&3;switch(logic){case 0:out=x&y;break;case 1:out=x|y;break;case 2:out=x^y;break;default:out=(uint16_t)~x;}
   /* v62 OR/XOR AV is operand-order sensitive; it is not the result sign. */
   flags_alu(out,0,(logic==1 || logic==2) && (x&0x8000) && !(y&0x8000));r[reg]=out;
  }else{
   unsigned bit=((hi&6)<<1)|((lo>>5)&3);uint16_t mask=(uint16_t)(1u<<bit);
   int overflow=0;
   switch((lo>>3)&3){case 0:out=y&~mask;break;
   /* Guide p78 puts the mask first in OR, consistent with v62 BSET.15 AV. */
   case 1:out=y|mask;overflow=bit==15 && !(y&0x8000);break;
   case 2:out=y^mask;break;default:out=y&mask;}
   flags_alu(out,0,overflow);r[2+(hi&1)]=out;
  }
 }
 else if((w&0xf800)==0xe000){
  if(lo&0x80){unsigned a=lo&127;if(hi&4)setreg(hi&3,io_read(a));else io_write(a,r[hi&3]);}
  else if((lo&3)==0){unsigned idx=(lo>>2)&3,mod=(lo>>4)&3;if(lo&0x40)setreg(reg,indirect_read(idx,mod,INDIRECT_DM));else indirect_write(idx,mod,r[reg],INDIRECT_DM);}
  else if((lo&0xc3)==0x41)setreg(reg,indirect_read((lo>>2)&3,(lo>>4)&3,INDIRECT_ROM));
  else if((lo&0xc7)==0x42)setreg(2+((lo>>5)&1),shift_value(r[reg],(lo>>3)&3,io[0x3e]>15?16:io[0x3e],0));
  else fail(S9_UNKNOWN_OPCODE,last_pc);
 }
 else if((w&0xf800)==0xe800)r[reg]=arithmetic(r[(lo>>5)&7],r[yreg[lo&3]],(lo>>2)&7);
 else if((w&0xf800)==0xf000)mac(w);
 else if(hi==0xf8 && !(lo&3))r[(lo>>2)&7]=r[(lo>>5)&7];
 else if(hi==0xf8 && (lo&0x1e)==2){if(lo&1)setreg((lo>>5)&7,pop());else push(r[(lo>>5)&7]);}
 else if((hi&0xfe)==0xfa)setreg(2+(hi&1),shift_value(r[(lo>>5)&7],(lo>>3)&3,(lo&7)+1,1));
 else if(hi==0xfc && (lo&0x80)){
  if(lo&0x40){if((lo!=0xd5 && lo!=0xd6) || !v62_loop_guard_transfer(last_pc))io_write(lo&63,pop());}
  else push(io_read(lo&63));
 }
 else if((w&0xff80)==0xfc00)v62_loop_do((lo>>6)&1u,lo&63u);
 else if(hi==0xfd || hi==0xfe){
  uint16_t low=program_read(pc,1);pc=(pc+1)&0xffffffu;
  if(!status){
   if(hi==0xfd){
    uint16_t sp=io[0x18];push((uint16_t)pc);push((uint16_t)(pc>>16));
    if(!status && v62_loop_active())v62_loop_call(sp,pc);
   }
   pc=((uint32_t)lo<<16)|low;
  }
 }
 else if(w==0xff40){
  uint16_t ret=pop();
  if(!status){pc=(pc&0xff0000u)|ret;if(v62_loop_active())v62_loop_return();}
 }
 else if(w==0xff42 || w==0xff41){
  if(w==0xff41 && v62_loop_guard_transfer(last_pc))return status;
  uint32_t high=pop();
  if(!status){
   uint16_t low=pop();
   if(!status){
    pc=((high&255)<<16)|low;
    if(w==0xff41)io[0x20]|=0x8000;
    else if(v62_loop_active())v62_loop_return();
   }
  }
 }
 else if(w==0xfffc || w==0xfffe)v62_loop_end((w>>1)&1u);
 else if(w==0xffff){}
 else if(w==0xff01 || w==0xfffd || hi==0xfc)fail(S9_UNSUPPORTED,last_pc);
 else fail(S9_UNKNOWN_OPCODE,last_pc);
 if(!status && v62_loop_active())v62_loop_check_pc();
 return status;
}
uint32_t s9_run(uint32_t budget){uint32_t before=steps;while((uint32_t)(steps-before)<budget&&!status)s9_step();return (uint32_t)(steps-before);}
uint32_t s9_trace_ptr(void){return (uint32_t)(uintptr_t)trace;}
uint32_t s9_trace_capacity(void){return TRACE_CAP;}
uint32_t s9_trace_get(uint32_t index,uint32_t field){
 uint32_t available=trace_count<TRACE_CAP?trace_count:TRACE_CAP;
 if(index>=available||field>=6)return 0;
 uint32_t start=trace_count>TRACE_CAP?trace_count-TRACE_CAP:0;
 return trace[(start+index)%TRACE_CAP][field];
}
uint32_t s9_pcm_ptr(void){return (uint32_t)(uintptr_t)pcm;}
uint32_t s9_pcm_capacity(void){return PCM_CAP;}
int32_t s9_pcm_get(uint32_t index){
 uint32_t n=pcm_count<PCM_CAP?pcm_count:PCM_CAP,start=pcm_count>PCM_CAP?pcm_count-PCM_CAP:0;
 return index<n?pcm[(start+index)%PCM_CAP]:0;
}
uint32_t s9_pcm_meta(uint32_t index,uint32_t field){
 uint32_t n=pcm_count<PCM_CAP?pcm_count:PCM_CAP,start=pcm_count>PCM_CAP?pcm_count-PCM_CAP:0;
 return index<n && field<3?pcm_info[(start+index)%PCM_CAP][field]:0;
}

uint32_t s9_event_capacity(void){return EVENT_CAP;}
uint32_t s9_event_get(uint32_t index,uint32_t field){
 uint32_t n=event_count<EVENT_CAP?event_count:EVENT_CAP,start=event_count>EVENT_CAP?event_count-EVENT_CAP:0;
 return index<n && field<8?events[(start+index)%EVENT_CAP][field]:0;
}

/* Explicitly selected runner; ordinary s9_run()/s9_step() are unchanged. */
#include "s9-delay-accel.inc"
