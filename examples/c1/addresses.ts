// LBA/file lengths retain the upper word. This example does not call SD/ROM.
function advance(lba: u32, sectors: u32): u32 {
  let next: u32 = lba + sectors;
  if (next < lba) { return 0xffffffff; }
  return next;
}
function main(): u32 {
  const lba: u32 = 0x1234fff0;
  return (advance(lba, 0x30) << 1) ^ 0x80000001;
}
