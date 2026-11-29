// fontkit 3 ships without type declarations; pdf-lib only needs `create`.
declare module 'fontkit' {
  export function create(buffer: Uint8Array, postscriptName?: string): unknown;
}
