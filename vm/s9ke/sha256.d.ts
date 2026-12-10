/** Synchronous portable SHA-256 already shared by the browser and tooling. */
export function sha256HexSync(input:Uint8Array|ArrayBuffer|ArrayBufferView):string;
export function sha256Hex(input:Uint8Array|ArrayBuffer|ArrayBufferView,options?:{forceFallback?:boolean}):Promise<string>;
export default sha256Hex;
