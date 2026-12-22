package com.royalarena.chess;

import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.LinkedHashSet;
import java.util.function.BiConsumer;
import java.util.regex.Pattern;

/** No intent filter, no runtime host argument. Test inbox only accepts a reserved domain. */
final class VerifiedLinks {
    private static final String APPROVED_HOST="";
    private final String host;
    private String pending;
    private final LinkedHashSet<String> seen=new LinkedHashSet<>();
    VerifiedLinks(){host=APPROVED_HOST;}
    private VerifiedLinks(boolean fixture){host="links.invalid";}
    static VerifiedLinks fixture(){return new VerifiedLinks(true);}

    synchronized boolean offer(String raw,boolean verified){
        if(!verified || !StagingOrigin.valid("https://"+host) || raw==null || pending!=null ||
            raw.length()>400 || !raw.matches("https://"+Pattern.quote(host)+"/#(invite|verify-email|reset-password)=[a-f0-9]{64}"))return false;
        try{
            byte[] digest=MessageDigest.getInstance("SHA-256").digest(raw.getBytes(StandardCharsets.UTF_8));
            if(!seen.add(java.util.Base64.getEncoder().encodeToString(digest)))return false;
            if(seen.size()>32)seen.remove(seen.iterator().next());
        }catch(NoSuchAlgorithmException unavailable){return false;}
        pending=raw;
        return true;
    }
    synchronized void deliver(BiConsumer<String,String> handler){
        if(pending==null)return;
        String raw=pending;pending=null;
        String[] fields=raw.substring(raw.indexOf('#')+1).split("=");
        handler.accept(fields[0],fields[1]);
    }
}
