package com.royalarena.chess;

import org.junit.Test;
import static org.junit.Assert.*;

public class StagingOriginTest {
    @Test public void canonicalHttpsOnly() {
        assertTrue(StagingOrigin.valid("https://qa-1.example.org"));
        for (String origin : new String[]{"http://qa.example","https://x.local","https://*.example",
             "https://a@b.example","https://qa.example:123","https://qa.example/path","https://qa..example"}) {
            assertFalse(StagingOrigin.valid(origin));
        }
    }
}
