package com.royalarena.chess;

/** Native credentials are available only to the explicitly approved debug environments. */
final class NativeSocialPolicy {
    static boolean allowedOrigin(String origin) {
        return "https://127.0.0.1:8445".equals(origin)||"https://192.168.0.105:8446".equals(origin);
    }
}
