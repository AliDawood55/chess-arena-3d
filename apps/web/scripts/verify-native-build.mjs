import {join} from 'node:path';
import {nativeOutput,verifyNativeOutput,webRoot} from './native-distribution.mjs';
const mode=process.argv[2];
const summary=await verifyNativeOutput(nativeOutput(mode),join(webRoot,'public'),mode);
console.log('NATIVE_DISTRIBUTION '+JSON.stringify({mode,...summary}));
