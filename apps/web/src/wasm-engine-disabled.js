// Compile-time replacement for engine-free native distributions.
// No worker URL, executable, source archive, runtime download or server fallback.
export {UCI_MOVE,parseUci} from './uci.js';
export const ENGINE_AVAILABLE=false;
export const ENGINE_NAME='Local search';
export async function searchWasm(){throw Error('Advanced analysis is unavailable in this build.');}
