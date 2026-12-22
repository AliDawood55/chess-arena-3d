package com.royalarena.chess;

final class StagingOrigin {
    static boolean valid(String origin) {
        return origin.matches("https://(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}")
            && !origin.endsWith(".localhost") && !origin.endsWith(".local");
    }
}
