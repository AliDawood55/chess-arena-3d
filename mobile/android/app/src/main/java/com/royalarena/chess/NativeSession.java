package com.royalarena.chess;

import java.util.Arrays;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;

/** One native instance per account generation. Never registered with Capacitor. */
final class NativeSession {
    interface Vault {
        byte[] retrieve() throws Exception;
        void store(byte[] credential) throws Exception;
        void clear() throws Exception;
    }
    interface Exchange {
        Rotation rotate(byte[] credential) throws Exception;
        default Rotation login(String email,String password) throws Exception { throw new InvalidSession(); }
        default void revoke(byte[] credential) throws Exception { throw new InvalidSession(); }
    }
    static final class Rotation {
        final byte[] next;
        final Access access;
        Rotation(byte[] next, Access access) { this.next = next; this.access = access; }
    }
    static final class Access {
        final String token;
        final long expiresAt;
        Access(String token, long expiresAt) { this.token = token; this.expiresAt = expiresAt; }
    }
    static final class InvalidSession extends Exception {}
    private final Vault vault;
    private final Exchange exchange;
    private final Executor worker;
    private boolean active, online, closed;
    private CompletableFuture<Access> pending;
    private Access cached;
    private byte[] rotating;
    private boolean deleted;

    NativeSession(Vault vault, Exchange exchange, Executor worker) {
        this.vault = vault;
        this.exchange = exchange;
        this.worker = worker;
    }

    synchronized boolean current(String bearer) {return cached!=null&&cached.token.equals(bearer);}

    synchronized void restore(Access access) {
        if(closed || pending!=null || cached!=null)throw new IllegalStateException();
        cached=access;
        active=true;
        online=true;
    }

    synchronized void availability(boolean active, boolean online) {
        this.active=active;
        this.online=online;
    }

    synchronized CompletableFuture<Access> access() {
        if(closed || !active || !online)return rejected();
        if(pending==null && cached!=null && cached.expiresAt>System.currentTimeMillis()+15000)
            return CompletableFuture.completedFuture(cached);
        return refresh();
    }

    synchronized CompletableFuture<Access> login(String email,String password) {
        if(email==null || password==null || pending!=null || cached!=null)return rejected();
        return begin(email,password);
    }

    synchronized CompletableFuture<Access> refresh() { return begin(null,null); }

    private CompletableFuture<Access> begin(String email,String password) {
        if(closed || !active || !online)return rejected();
        if(pending!=null)return pending.thenApply(value->value);
        CompletableFuture<Access> flight=new CompletableFuture<>();
        pending=flight;
        try { worker.execute(()->rotate(flight,email,password)); }
        catch(RuntimeException rejected){pending=null;return rejected();}
        return flight.thenApply(value->value);
    }

    private CompletableFuture<Access> rejected() {
        CompletableFuture<Access> result = new CompletableFuture<>();
        result.completeExceptionally(new IllegalStateException("Session unavailable"));
        return result;
    }

    private void rotate(CompletableFuture<Access> flight,String email,String password) {
        byte[] current=null;
        Rotation rotation=null;
        boolean clearFailed=false;
        boolean revokeFailed=false;
        try {
            synchronized(this){
                if(closed || !active || !online)return;
                current=vault.retrieve();
                if(email==null){
                    if(current==null)throw new InvalidSession();
                    // Consume locally before dispatch, including across a crash or lost reply.
                    vault.clear();
                    rotating=current;
                } else if(current!=null) {
                    // Restoration or explicit logout is required before switching accounts.
                    return;
                }
                cached=null;
            }
            rotation=email==null?exchange.rotate(current):exchange.login(email,password);
            synchronized(this){
                if(!closed){
                    vault.store(rotation.next);
                    cached=rotation.access;
                    return;
                }
                if(deleted || current!=null)return; // Deletion or logout already revoked this family.
            }
            // Logout won while login/rotation was in flight. Never touch a new owner's vault.
            exchange.revoke(rotation.next);
        } catch(Exception unavailable){
            boolean orphan=false;
            synchronized(this){
                if(!closed){
                    closed=true;
                    cached=null;
                    orphan=rotation!=null;
                    try {vault.clear();} catch(Exception failure){clearFailed=true;}
                }
            }
            // The server may have issued a fresh family even if the vault write failed.
            if(orphan){
                try {exchange.revoke(rotation.next);} catch(Exception failure){revokeFailed=true;}
            }
        } finally {
            synchronized(this){
                rotating=null;
                if(current!=null)Arrays.fill(current,(byte)0);
                if(rotation!=null && rotation.next!=null)Arrays.fill(rotation.next,(byte)0);
                pending=null;
                if(rotation!=null && cached!=null && !closed && active && online)flight.complete(cached);
                else flight.completeExceptionally(new IllegalStateException(clearFailed?"Clear failed":revokeFailed?"Revocation unconfirmed":"Session unavailable"));
            }
        }
    }

    // Call on an IO executor. Local closure is terminal even if remote revocation fails.
    void logout() throws Exception { finish(true); }
    void accountDeleted() throws Exception { finish(false); }
    private void finish(boolean revoke) throws Exception {
        byte[] proof=null;
        boolean clearFailed=false;
        try {
            synchronized(this){
                if(closed)return;
                closed=true;
                deleted=!revoke;
                cached=null;
                if(pending!=null)pending.cancel(false);
                try { if(revoke)proof=rotating!=null?rotating.clone():vault.retrieve(); }
                finally {
                    try {vault.clear();} catch(Exception failure){clearFailed=true;}
                }
            }
            if(proof!=null)exchange.revoke(proof);
        } finally {
            if(proof!=null)Arrays.fill(proof,(byte)0);
            if(clearFailed)throw new IllegalStateException("Clear failed");
        }
    }
}
