import { mix16x8 } from '@s9ke/word-kernels';

function main(): u16 {
  return mix16x8(0x1234, 0x1357, 0xa5a5);
}
