// heic-decode ships without types. Only what lib/social/media.ts uses.
declare module "heic-decode" {
  type Decoded = { width: number; height: number; data: Uint8ClampedArray };
  type Lazy = { width: number; height: number; decode: () => Promise<Decoded> };
  type Decoder = ((o: { buffer: Uint8Array | ArrayBuffer }) => Promise<Decoded>) & {
    all: (o: { buffer: Uint8Array | ArrayBuffer }) => Promise<Lazy[] & { dispose: () => void }>;
  };
  const decode: Decoder;
  export default decode;
}
