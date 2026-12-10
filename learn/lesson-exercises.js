// 对照项使用原始源码的行号；省略 file 表示 main.ts。每项测试从原始源码开始替换。
export const lessonExercises = {
  'words-and-types': {
    compare: [
      { line: 2, mnemonic: 'ST', note: '把 0xffff 存进 last 的一个 16 位栈槽。' },
      { line: 3, mnemonic: 'LD', note: '读回 last 供后面的加法使用；加 1 后只保留低 16 位，结果是 0。' },
    ],
    tests: [
      { label: '改用 32 位计数', edits: [['main(): u16', 'main(): u32'], ['last: u16', 'last: u32']], expected: 65536 },
      { label: '加到 16 位上限', edits: [['0xffff', '0xfffe']], expected: 65535 },
    ],
  },
  'variables-and-moves': {
    compare: [
      { line: 3, mnemonic: 'LD', note: '从 stock 的栈槽读出当前库存。' },
      { line: 3, mnemonic: 'ST', note: '把读出的值存进 before 的独立栈槽。' },
      { line: 4, mnemonic: 'ST', note: '把减完的库存写回 stock；before 保留原值。' },
    ],
    tests: [
      { label: '领用 8 件', edits: [['stock - 5', 'stock - 8']], expected: 8 },
    ],
  },
  'arithmetic-and-carry': {
    compare: [
      { line: 3, mnemonic: 'ADC', note: '高字相加时，把低字从 0xffff 加到 0x0002 产生的进位也加进去。' },
      { line: 4, mnemonic: 'SUB', note: '低字 2 减 5 得到 0xfffd；这次借位使 CF 为 0。' },
      { line: 4, mnemonic: 'SBC', note: 'CF 为 0 时，高字除了减去高字减数，还要再减 1。' },
    ],
    tests: [
      { label: '减到低字恰好为零', edits: [['added - 5', 'added - 2']], expected: 0x00020000 },
      { label: '加减都不跨低字边界', edits: [['0x0001ffff', '0x0001fffb']], expected: 0x0001fff9 },
    ],
  },
  'bit-masks': {
    compare: [
      { line: 3, mnemonic: 'OR', note: '掩码 0x0004 把第 2 位置为 1。' },
      { line: 4, mnemonic: 'AND', note: '与取反后的掩码相与，只清除第 3 位。' },
      { line: 5, mnemonic: 'XOR', note: '掩码 0x0001 只翻转第 0 位。' },
    ],
    tests: [
      { label: '改为翻转第 1 位', edits: [['flags ^ 0x0001', 'flags ^ 0x0002']], expected: 0x0007 },
    ],
  },
  'shifts-and-fields': {
    compare: [
      { line: 4, mnemonic: 'SL', note: '两条 SL 分别左移 8 位和 4 位，把通道编号移到高 4 位。' },
      { line: 4, mnemonic: 'OR', note: '把移好的通道编号和低 12 位的读数合成一个字。' },
      { line: 5, mnemonic: 'SRL', note: '两条 SRL 共右移 12 位，高位补 0，留下通道编号。' },
    ],
    tests: [
      { label: '右移计数改成 28', edits: [['packet >> 12', 'packet >> 28']], expected: 0xb },
      { label: '右移计数改成 16', edits: [['packet >> 12', 'packet >> 16']], expected: 0xb0ab },
    ],
  },
  'unsigned-comparisons': {
    compare: [
      { line: 4, mnemonic: 'JEQ', note: '第一条 JEQ 在高字相等时跳去比较低字；后面的 JEQ 检查参与大小判断的两个字是否相等。' },
      { line: 4, mnemonic: 'JAC', note: '用减法后的 CF 判断有无借位；本例 0x8000 减 0x7fff 不借位，继续检查是否相等。' },
    ],
    tests: [
      { label: '上次读数的高字更大', edits: [['0x00017fff', '0x00020000']], expected: 0 },
      { label: '两个读数完全相同', edits: [['0x00017fff', '0x00018000']], expected: 0 },
    ],
  },
  'short-circuit': {
    compare: [
      { line: 5, mnemonic: 'JNE', note: 'enabled 非零时才跳过紧接的 JMPFF，继续比较 reading。' },
      { line: 5, mnemonic: 'JEQ', note: '左边结果为 0 时跳去读取 override；左边为真时不读它。' },
    ],
    tests: [
      { label: '只打开手动放行', edits: [['override: bool = false', 'override: bool = true']], expected: 1 },
      { label: '只打开读数检查', edits: [['enabled: bool = false', 'enabled: bool = true']], expected: 1 },
    ],
  },
  'if-else': {
    compare: [
      { line: 4, mnemonic: 'JNE', note: '条件非零时跳过通往 else 的 JMPFF，继续执行 if 块。' },
      { line: 5, mnemonic: 'RETFF', note: 'if 路径把 limit 交给调用方。' },
      { line: 7, mnemonic: 'RETFF', note: 'else 路径原样返回 input。' },
    ],
    tests: [
      { label: '超过上限，返回上限', edits: [['limit: u16 = 30', 'limit: u16 = 25']], expected: 25 },
      { label: '低于上限，返回原值', edits: [['input: u16 = 37', 'input: u16 = 24']], expected: 24 },
    ],
  },
  'while-loops': {
    compare: [
      { line: 4, mnemonic: 'JAC', note: 'i 减 5 不借位时，跳去区分 i 等于 5 还是大于 5；只有后者退出循环。' },
      { line: 6, mnemonic: 'ST', note: '把加 1 后的 i 写回栈槽，回到循环条件时读到的是新值。' },
      { line: 8, mnemonic: 'RETFF', note: '循环结束后返回 sum；一次也没进循环时，sum 仍是 0。' },
    ],
    tests: [
      { label: '首次检查就退出', edits: [['i: u16 = 1', 'i: u16 = 6']], expected: 0 },
      { label: '只累加 3 到 5', edits: [['i: u16 = 1', 'i: u16 = 3']], expected: 12 },
    ],
  },
  'first-function': {
    compare: [
      { line: 6, mnemonic: 'CALLFF', note: 'main 把实参 4 压栈后，保存返回地址并跳到 plusOne。' },
      { line: 2, mnemonic: 'LD', note: 'plusOne 从栈中读出参数 n，再加 1。' },
      { line: 2, mnemonic: 'RETFF', note: '结果留在 R0，按保存的地址回到 main。' },
    ],
    tests: [
      { label: '给 plusOne 传入 9', edits: [['plusOne(4)', 'plusOne(9)']], expected: 10 },
      { label: '传入 16 位上限', edits: [['plusOne(4)', 'plusOne(0xffff)']], expected: 0 },
    ],
  },
  'functions-and-stack': {
    compare: [
      { line: 11, mnemonic: 'CALLFF', note: 'main 压入两个 u32 实参后调用 total。' },
      { line: 7, mnemonic: 'CALLFF', note: 'total 调用 merge；本地的 offset 仍保存在 total 的栈帧里。' },
      { line: 2, mnemonic: 'RETFF', note: 'merge 回到 total，R0、R1 分别带回结果的低字和高字。' },
    ],
    tests: [
      { label: '第二段计数为零', edits: [['total(0xffff, 7)', 'total(0xffff, 0)']], expected: 0x00010000 },
    ],
  },
  'module-boundaries': {
    compare: [
      { line: 4, mnemonic: 'CALLFF', note: 'main.ts 调用 level.ts 公开的 clampLevel。' },
      { line: 6, file: 'level.ts', mnemonic: 'CALLFF', note: 'clampLevel 调用模块内部的 maxLevel 取得上限。' },
      { line: 2, file: 'level.ts', mnemonic: 'RETFF', note: 'maxLevel 把 12 带回给 clampLevel；这个调用没有出现在 main.ts。' },
    ],
    tests: [
      { label: '等级低于上限', edits: [['clampLevel(17)', 'clampLevel(9)']], expected: 9 },
      { label: '等级等于上限', edits: [['clampLevel(17)', 'clampLevel(12)']], expected: 12 },
    ],
  },
  'packed-readings-capstone': {
    compare: [
      { line: 6, mnemonic: 'AND', note: '用 0x000f 保留剩余数据的低 4 位，取出本轮读数。' },
      { line: 10, mnemonic: 'SRL', note: '丢掉处理完的低 4 位，把下一组读数移到低位。' },
      { line: 18, mnemonic: 'ADC', note: '历史计数和本批计数的低字相加后，把进位计入累计结果的高字。' },
    ],
    tests: [
      { label: '只计入 6 及以上的读数', edits: [['countAlerts(0xa351, 5)', 'countAlerts(0xa351, 6)']], expected: 65536 },
      { label: '四个读数都恰好达标', edits: [['countAlerts(0xa351, 5)', 'countAlerts(0x5555, 5)']], expected: 65539 },
    ],
  },
};
