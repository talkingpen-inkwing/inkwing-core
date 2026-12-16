function rotate(value: u32): u32 {
  return (value << 5) | (value >> 27);
}
function combine(a: u32, b: u32, choose: bool): u32 {
  if (choose && (a !== b)) { return rotate(a) + rotate(b); }
  return a - b;
}
function main(): u32 {
  return combine(0x12345678, combine(0xdeadbeef, 0x00010001, false), true);
}
