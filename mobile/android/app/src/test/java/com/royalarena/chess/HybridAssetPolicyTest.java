package com.royalarena.chess;
import org.junit.Test;
import static org.junit.Assert.*;
public class HybridAssetPolicyTest {
 @Test public void packagedAssetsAndApiAreSeparate(){
  assertEquals(HybridAssetPolicy.Route.LOCAL,HybridAssetPolicy.route("/","GET",true));
  assertEquals(HybridAssetPolicy.Route.LOCAL,HybridAssetPolicy.route("/models/shop/diamond.glb","GET",false));
  assertEquals(HybridAssetPolicy.Route.LOCAL,HybridAssetPolicy.route("/assets/index-123.js","GET",false));
  assertEquals(HybridAssetPolicy.Route.API,HybridAssetPolicy.route("/api/v1/me/shop/buy","POST",false));
  assertEquals(HybridAssetPolicy.Route.API,HybridAssetPolicy.route("/api/v1/games/abc/events","GET",false));
  for(String p:new String[]{"/api/v1/me","/assets/index-123.js","/other"})assertEquals(HybridAssetPolicy.Route.DENY,HybridAssetPolicy.route(p,"GET",true));
  for(String p:new String[]{"/assets/../index.html","/assets/%2e%2e/index.html","/api/v1/../me","/engine/x.wasm","/native-profile.json","/api/v1","/models/shop/.env"})assertEquals(HybridAssetPolicy.Route.DENY,HybridAssetPolicy.route(p,"GET",false));
  assertEquals(HybridAssetPolicy.Route.DENY,HybridAssetPolicy.route("/api/v1/me","DELETE",false));
  assertEquals("hybrid/index.html",HybridAssetPolicy.asset("/"));
  assertEquals("model/gltf-binary",HybridAssetPolicy.mime("/models/shop/diamond.glb"));
 }
 @Test public void fixedSecureOrigin(){
  assertTrue(HybridAssetPolicy.validOrigin("https://127.0.0.1:8445"));
  assertTrue(HybridAssetPolicy.validOrigin("https://qa.example.org"));
  assertTrue(HybridAssetPolicy.validOrigin("https://192.168.0.105:8446"));
  assertFalse(HybridAssetPolicy.validOrigin("http://192.168.0.105:8446"));
  assertFalse(HybridAssetPolicy.validOrigin("https://192.168.0.106:8446"));
  for(String p:new String[]{"http://127.0.0.1:8445","https://127.0.0.1:8446","https://qa.example.org/path","https://u@qa.example.org","https://qa.local"})assertFalse(HybridAssetPolicy.validOrigin(p));
 }
}
