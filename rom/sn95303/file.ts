// Fixed SN95303/v62 file primitives. No application filename/open wrapper is reused.
import {romServices} from './services.ts';
export const fileRom={read512:romServices['file.read512'].entry,write512:romServices['file.write512'].entry,close:romServices['file.close'].entry,error:romServices['file.error'].entry,buildSeekTable:romServices['file.buildSeekTable'].entry,seek:romServices['file.seek'].entry} as const;
export const romFileFormat={metadataWords:19,seekTableWords:256,words:275,
 fields:{media:0,parentDirectory:1,directoryIndex:3,firstCluster:5,currentCluster:7,cachedSector:9,position:11,size:13,error:15,open:16,attributes:17,flags:18,seekTable:19},
 provenance:{initialization:'V62 41f2cf..41f32d',openFields:'V62 41fce2..41fd39',seekTableCall:'V62 41f342..41f35a',read:'ROM 28aa63/2843b5'},
 rawReturns:{read512:'1 accepted (including partial final block), 0 EOF/failure; position delta gives bytes',write512:'1 accepted in root write-mode probe, 0 failure',close:'1 accepted in root write-mode probe',buildSeekTable:'0 success, nonzero failure in tested paths'},
 fieldCaveat:'offset9 cache cursor is mode-dependent; legacy cachedSector name is not a confirmed SD LBA. Write-mode flags11/attrs32 and root directory index are observed, full non-root lifecycle is unbound',
 completeFootprint:null,staticStackWords:null,irqSafety:null,hardwareValidated:false} as const;
