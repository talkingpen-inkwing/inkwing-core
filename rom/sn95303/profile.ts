// Layer 2: chip/ROM identity only. No board pins, UI, business state or VM imports.
export const sn95303Rom={id:'sn95303-rom-v62',cpu:'S9KE',addressUnit:'16-bit-word',
  low:{file:'low-v62.rom',bytes:32768,startWord:0,limitWord:0x4000,sha256:'857956f08bdafaf70a1c2c884df84debd090b9e2718049c1372ac58bdb96ac7f'},
  high:{file:'high-v62.rom',bytes:98304,startWord:0x280000,limitWord:0x28c000,sha256:'7574c88ccce03f25b370b759af5c9a07599823b040d84b50f08a6a76f2cf01a0'},
  hardwareValidated:false,
} as const;
