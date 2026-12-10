import {enc} from '../../compiler/encoder.ts';
import type {NativeFunction} from '../../compiler/backend.ts';

// 芯片层寄存器操作；与mmc-v2按键/电源保持脚无关，不是ROM函数调用。
// 固定v62 USB循环620b..620d使用同样的read/BSET.14/write序列。
// 这里只证明指令与访问顺序；VM没有可信的实体WDT超时/复位时序模型。
export const watchdogContract={ioWord:0x29,refreshBit:14,
  originalStartupFileByte:0x5346,originalProgramWord:0x620b,
  originalWords:[0xe6a9,0xcece,0xe2a9],physicalTimingValidated:false} as const;
export function watchdogRefreshWords():number[]{
  return [enc.ioRead(2,watchdogContract.ioWord),0xcece,enc.ioWrite(watchdogContract.ioWord,2)];
}
export const watchdogFeedNative:NativeFunction={name:'sn95303WatchdogFeed',params:[],ret:'u16',
  abi:'c1-far-le16',stackWords:2,romBindings:false,
  words:[...watchdogRefreshWords(),...enc.imm(2,0),enc.retff]};
