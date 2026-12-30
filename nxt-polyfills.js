import { Buffer } from 'buffer';

// Install Node-compatible Buffer global before browser Git modules evaluate.
if (typeof globalThis.Buffer === 'undefined') {
  globalThis.Buffer = Buffer;
}
if (typeof window !== 'undefined' && typeof window.Buffer === 'undefined') {
  window.Buffer = Buffer;
}

export { Buffer };
