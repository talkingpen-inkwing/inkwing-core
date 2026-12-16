// isa 引用 catalog.js 的指令族 ID，也可用于对照普通源码未生成的指令。
export const lessons = [
  {
    id: 'words-and-types',
    title: '01 · 一个字有多宽？',
    summary: '用计数器的最后一格认识 16 位机器字和无符号回绕。',
    explain: [
      'S9KE 的一个机器字是 16 位，也就是两个字节。u16 占一字，范围是 0 到 65535；u32 占两字，范围是 0 到 4294967295。一个 u32 的低字放低 16 位，高字放高 16 位。',
      '整数运算每一步都按类型宽度回绕：u16 只保留低 16 位，u32 只保留低 32 位。0xffff 是合法的 u16 字面量，但不能把 0x10000 直接写成 u16 字面量。',
      'bool 只有 true 和 false，在 VM 结果中分别显示为 1 和 0。它和整数不能隐式转换；不同宽度的整数变量也不能混算。',
      '这是采用 TypeScript 写法的静态整数子集。程序从无参数的 main() 开始，本课用 return 把结果交给隔离 VM，无需接板。',
    ],
    challenge: '把 main 的返回类型和 last 的类型都改成 u32。先预测 0xffff 加 1 会不会回到 0，再运行。',
    source: `function main(): u16 {
  const last: u16 = 0xffff;
  return last + 1;
}`,
    expected: 0,
    isa: ['move', 'alu'],
  },
  {
    id: 'variables-and-moves',
    title: '02 · 变量、赋值与数据搬运',
    summary: '保存扣减前的库存，再用两个变量算出领用了多少件。',
    explain: [
      '用 let 声明可以重新赋值的局部变量，用 const 声明只初始化一次的局部变量。两者都要写出类型并给出初值。',
      '赋值先算右边，再把值写入左边。before 初始化时复制了 stock 当时的值，后面修改 stock 不会影响 before。',
      '从机器的角度看，常量先装入寄存器，当前编译器用栈帧里的 RAM 槽保存局部变量。算式需要变量时，先从槽里读值，更新变量时再写回。',
    ],
    challenge: '把扣减量从 5 改成 8。分别写下 before、stock 和返回值，再运行核对。',
    source: `function main(): u16 {
  let stock: u16 = 12;
  const before: u16 = stock;
  stock = stock - 5;
  return before - stock;
}`,
    expected: 5,
    isa: ['move', 'memory'],
  },
  {
    id: 'arithmetic-and-carry',
    title: '03 · 加减法：进位和借位',
    summary: '让累计计数跨过低字边界，再减回去。',
    explain: [
      '加 3 时，低字 0xffff 变成 0x0002，并向高字进 1；所以 0x0001ffff 加 3 得到 0x00020002。',
      '减 5 时，低字 2 不够减，要向高字借 1；结果是 0x0001fffd。普通源码只写加减，后端把 u32 加法拆成低字 ADD、高字 ADC，减法拆成低字 SUB、高字 SBC。',
      '加法的 CF=1 表示有进位；减法的 CF=1 表示没有借位。SBC 会在 CF=0 时额外减 1。',
    ],
    challenge: '把减数 5 改成 2。预测结果的高字和低字，并判断这次是否需要借位。',
    source: `function main(): u32 {
  const start: u32 = 0x0001ffff;
  const added: u32 = start + 3;
  return added - 5;
}`,
    expected: 0x0001fffd,
    isa: ['alu'],
  },
  {
    id: 'bit-masks',
    title: '04 · 位掩码：设置、清除和翻转',
    summary: '用一个 u16 保存多项独立开关，只改指定的位。',
    explain: [
      '最低位编号是 0。把一位的权值作为掩码：第 0、1、2、3 位的掩码分别是 0x0001、0x0002、0x0004、0x0008。',
      '按位或 | 用于置位，按位与 & 配合取反 ~ 用于清位，异或 ^ 用于翻转。本例从 0x0009 开始，依次得到 0x000d、0x0005、0x0004。',
      '按位与也可以读位：先保留掩码选中的位，再与 0 比较才得到 bool。这里的普通位表达式用 AND、OR、XOR、NOT；S9KE 另有专门的单个位操作指令。',
    ],
    challenge: '保留置位和清位两行，把最后一行改成翻转第 1 位。先画出末尾四位，再验证。',
    source: `function main(): u16 {
  let flags: u16 = 0x0009;
  flags = flags | 0x0004;
  flags = flags & ~0x0008;
  flags = flags ^ 0x0001;
  return flags;
}`,
    expected: 0x0004,
    isa: ['bits'],
  },
  {
    id: 'shifts-and-fields',
    title: '05 · 移位：打包和取出字段',
    summary: '把通道编号放在高 4 位，把读数放在低 12 位，再取回通道编号。',
    explain: [
      '先左移 12 位，把通道编号 0xb 放到高 4 位。读数 0x0ab 已经能放进低 12 位，用按位或拼成 0xb0ab。',
      '右移 12 位取回 0xb。这里的 >> 是逻辑右移，高位补 0；左移超出类型宽度的位会丢弃。',
      '移位数必须是能放进 u16 的整数字面量。u16 只看计数的低 4 位，u32 只看低 5 位，因此 u16 移 16 位等于移 0 位。S9KE 单条立即移位只做 1 到 8 位，本例的 12 位移位由后端拆成多条。',
    ],
    challenge: '把最后的右移计数从 12 改成 28。根据计数规则判断能否取回同一个通道编号。',
    source: `function main(): u16 {
  const channel: u16 = 0xb;
  const reading: u16 = 0x0ab;
  const packet: u16 = (channel << 12) | reading;
  return packet >> 12;
}`,
    expected: 0xb,
    isa: ['shift', 'bits'],
  },
  {
    id: 'unsigned-comparisons',
    title: '06 · 比较：从整数到布尔值',
    summary: '比较低字最高位不同的两个累计读数。',
    explain: [
      '整数比较产生 bool。相等和不等分别写 === 和 !==，大小比较用 <、<=、>、>=。',
      '比较 u32 的大小，先比高字，只有高字相等时才比低字。本例高字都是 1，低字 0x8000 大于 0x7fff；最高位在这里不表示负数。',
      '当前后端用减法设置标志，再按零标志或进位标志分支。源码按无符号规则比较，不需要自己判断标志。',
    ],
    challenge: '把 previous 改为 0x00020000。说明为什么即使它的低字更小，返回值也会变成 0。',
    source: `function main(): bool {
  const current: u32 = 0x00018000;
  const previous: u32 = 0x00017fff;
  return current > previous;
}`,
    expected: 1,
    isa: ['alu', 'branch'],
  },
  {
    id: 'short-circuit',
    title: '07 · 逻辑条件与短路',
    summary: '用启用开关、读数上限和手动放行组成一个布尔条件。',
    explain: [
      '&& 左边为 false 时跳过右边；|| 左边为 true 时跳过右边。! 对一个 bool 取反。按位运算 & 和 | 处理的是整数位，没有短路。',
      '本例 enabled 为 false，内层的读数比较不会执行。外层的左边也是 false，所以继续求值 override，得到 false。',
      '把先检查的条件写在左边。当前后端用分支跳过不必计算的部分；右边即使没有执行，也仍须通过编译时的类型检查。',
    ],
    challenge: '先只把 override 改成 true；再把它改回 false，只把 enabled 改成 true。预测两次的返回值，并说明各自跳过了哪些表达式。',
    source: `function main(): bool {
  const enabled: bool = false;
  const override: bool = false;
  const reading: u16 = 72;
  return (enabled && (reading < 100)) || override;
}`,
    expected: 0,
    isa: ['branch'],
  },
  {
    id: 'if-else',
    title: '08 · if / else：按条件选择路径',
    summary: '把输入限制在设定的上限以内。',
    explain: [
      'if 的条件必须是 bool；条件为 true 执行第一块，否则执行 else 块。编译器根据比较结果跳转。',
      '输入超过上限时返回上限；否则原样返回。两块都直接 return，所以每条路径都有返回值。输入等于上限时走 else，结果仍等于上限。',
    ],
    challenge: '把 input 分别改成 24 和 30。预测每次进入哪个分支、返回什么。',
    source: `function main(): u16 {
  const input: u16 = 37;
  const limit: u16 = 30;
  if (input > limit) {
    return limit;
  } else {
    return input;
  }
}`,
    expected: 30,
    isa: ['branch'],
  },
  {
    id: 'while-loops',
    title: '09 · while：用条件控制重复',
    summary: '用计数变量和累加器求 1 到 5 的和。',
    explain: [
      'while 每轮先检查条件；首次检查就是 false 时，循环体一次也不执行。这里先把 i 加进 sum，再把 i 加 1；当 i 变成 6 时退出。',
      '退出依赖循环状态持续推进。忘记更新 i 会让这个示例一直循环，VM 最终会耗尽指令预算。选上限时也要留意计数器回绕。',
      '普通 while 编译为条件分支和回跳，不生成 S9KE 的 Do0/Do1、Loop0/Loop1。后者是配对的硬件计数循环，有独立的槽位和生命周期规则，不会每轮重新求一个 bool 条件。',
    ],
    challenge: '把 i 的初值改成 6。先判断循环体执行几次，再核对返回值。',
    source: `function main(): u16 {
  let i: u16 = 1;
  let sum: u16 = 0;
  while (i <= 5) {
    sum = sum + i;
    i = i + 1;
  }
  return sum;
}`,
    expected: 15,
    isa: ['branch', 'loop'],
  },
  {
    id: 'first-function',
    title: '10 · 函数：给一小段代码起名字',
    summary: '把“加一”写成一个能重复用的小工具。',
    explain: [
      '函数像一台小机器：n 是放进去的数字，return 是送出来的数字。plusOne(4) 就是把 4 交给它。',
      'main 是程序入口。运行到 plusOne(4) 时，CPU 去执行 plusOne，拿到结果后再回到 main。',
    ],
    challenge: '把 4 改成 9。先算返回值，再运行 VM。',
    source: `function plusOne(n:u16):u16 {
  return n + 1;
}

function main():u16 {
  return plusOne(4);
}`,
    expected: 5,
    isa: ['alu', 'call'],
  },
  {
    id: 'functions-and-stack',
    title: '11 · 调用：CPU 怎么回到原处？',
    summary: '把两段计数相加，观察嵌套调用如何保留本地值并带回结果。',
    explain: [
      '每个参数和返回值都要标类型。main 调用 total，total 再调用 merge；merge 合并两段计数，total 加上本地修正量 1。',
      '当前调用约定按顺序把参数压入栈，u32 每个值先压低字、再压高字。CALLFF 保存返回地址，被调函数保存旧帧基址 Ix1，并为局部值留出空间。',
      '返回时用 R0 带回低字，用 R1 带回 u32 的高字；RETFF 回到调用点，调用方清理参数。编译器用调用图估算最大栈深度，因此拒绝递归。',
    ],
    challenge: '把 total 的第二个实参从 7 改成 0。算出 merge 的返回值，再算加 1 后 total 的返回值。',
    source: `function merge(first: u32, second: u32): u32 {
  return first + second;
}

function total(first: u32, second: u32): u32 {
  const offset: u32 = 1;
  return offset + merge(first, second);
}

function main(): u32 {
  return total(0xffff, 7);
}`,
    expected: 0x00010007,
    isa: ['call'],
  },
  {
    id: 'module-boundaries',
    title: '12 · 模块：公开入口与私有实现',
    summary: '让调用方只依赖限制等级的函数，把上限策略留在模块内部。',
    explain: [
      'export function 标记供其他模块具名导入的函数。本例公开 clampLevel；maxLevel 保留在实现内部。调用方只需要知道参数和返回值都是 u16。',
      '下方 main.ts 只导入一个公开函数。展开“本课的其他源码文件”可以读到 level.ts。编译器在构建时解析这个导入，并给两个文件的指令分别生成源码位置。',
      '拆文件后仍然是静态函数调用。普通源码不支持运行时加载、乘除取余、有符号整数、中断处理函数或直接硬件 I/O。乘累加、RETI 和 I/O 读写属于 S9KE 指令层；目标相关的原生接口需要构建工具显式提供。',
    ],
    challenge: '把 main 传入的 17 改成 9，再改成 12。预测什么时候会触及上限；然后尝试导入私有的 maxLevel，看看诊断指向哪里。',
    source: `import { clampLevel } from "./level.ts";

function main(): u16 {
  return clampLevel(17);
}`,
    modules: { 'level.ts': `function maxLevel(): u16 {
  return 12;
}

export function clampLevel(level: u16): u16 {
  const limit: u16 = maxLevel();
  if (level > limit) {
    return limit;
  }
  return level;
}` },
    expected: 12,
    isa: ['call', 'dsp', 'memory'],
  },
  {
    id: 'packed-readings-capstone',
    title: '13 · 综合练习：统计打包读数',
    summary: '扫描一个字中的四个读数，把达到阈值的个数记入累计计数。',
    explain: [
      '一个字里每 4 位是一个读数。每轮用 0x000f 取出低 4 位，按阈值判断是否计数，再逻辑右移 4 位准备下一轮。固定扫四轮，即使最高一组是 0 也会处理。',
      '0xa351 从低位到高位给出 1、5、3、10。达到阈值 5 的有 5 和 10，所以本批增加 2，历史计数 65535 加 2 得到 65537。',
      '单独的 countAlerts 只关心读数和阈值；main 负责累计。把输入换成新的常量就能重复验证，无需任何传感器或外设。',
    ],
    challenge: '保持打包读数不变，把阈值从 5 改成 6。逐项比较后预测累计计数，再运行检查低字是否回绕。',
    source: `function countAlerts(packed: u16, limit: u16): u32 {
  let remaining: u16 = packed;
  let position: u16 = 0;
  let count: u32 = 0;
  while (position < 4) {
    const reading: u16 = remaining & 0x000f;
    if (reading >= limit) {
      count = count + 1;
    }
    remaining = remaining >> 4;
    position = position + 1;
  }
  return count;
}

function main(): u32 {
  const previous: u32 = 0xffff;
  return previous + countAlerts(0xa351, 5);
}`,
    expected: 65537,
    isa: ['bits', 'shift', 'branch', 'alu', 'call'],
  },
];
