package com.royalarena.chess;
import org.junit.Test;
import static org.junit.Assert.*;
public class NativeSocialPolicyTest {
 @Test public void onlyApprovedExactHttpsOrigins(){
  assertTrue(NativeSocialPolicy.allowedOrigin("https://127.0.0.1:8445"));
  assertTrue(NativeSocialPolicy.allowedOrigin("https://192.168.0.105:8446"));
  for(String origin:new String[]{null,"http://192.168.0.105:8446","https://192.168.0.106:8446","https://192.168.0.105:8446/","https://192.168.0.105:8446.evil.test","https://user@192.168.0.105:8446","https://qa.example.org"})assertFalse(NativeSocialPolicy.allowedOrigin(origin));
 }
}
