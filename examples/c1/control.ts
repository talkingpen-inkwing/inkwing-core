// Modulo-u16 accumulation, lexical locals, unsigned comparisons and a loop.
function triangular(limit: u16): u16 {
  let sum: u16 = 65530;
  let i: u16 = 0;
  while (i <= limit) {
    if ((i & 1) === 0) { sum = sum + i; }
    else { sum = sum + 1; }
    i = i + 1;
  }
  return sum;
}
function main(): u16 {
  return triangular(12);
}
