// Default native-test bundle has no privileged provider. This file is
// replaced only by the explicit, separate native-bridge-test build mode.
// Do not probe globals, Capacitor plugins, URL parameters or browser storage.
export function getNativeExchange(){return null;}
