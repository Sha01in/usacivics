declare module "*.wasm" {
  const wasmModule: WebAssembly.Module;
  export default wasmModule;
}

declare module "*.bin" {
  const dataBuffer: ArrayBuffer;
  export default dataBuffer;
}
