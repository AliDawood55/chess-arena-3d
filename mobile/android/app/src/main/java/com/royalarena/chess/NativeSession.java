package com.royalarena.chess;

import java.util.Arrays;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;

// Inert until a native transport is reviewed. Never register this as a JS plugin.
final class NativeSession {
    interface Vault {
        byte[] retrieve() throws Exception;
        void store(byte[] credential) throws Exception;
        void clear() throws Exception;
    }
    interface Exchange {
        Rotation rotate(byte[] credential) throws Exception;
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

    NativeSession(Vault vault, Exchange exchange, Executor worker) {
        this.vault = vault;
        this.exchange = exchange;
        this.worker = worker;
    }

    synchronized void availability(boolean active, boolean online) {
        this.active = active;
        this.online = online;
    }

    synchronized CompletableFuture<Access> refresh() {
        if (closed || !active || !online) return rejected();
        if (pending == null) {
            CompletableFuture<Access> flight = new CompletableFuture<>();
            pending = flight;
            try { worker.execute(() -> rotate(flight)); }
            catch (RuntimeException rejected) { pending = null; return rejected(); }
            return flight.thenApply(value -> value);
        }
        return pending.thenApply(value -> value);
    }

    private CompletableFuture<Access> rejected() {
        CompletableFuture<Access> result = new CompletableFuture<>();
        result.completeExceptionally(new IllegalStateException("Session unavailable"));
        return result;
    }

    private void rotate(CompletableFuture<Access> flight) {
        byte[] current = null;
        Rotation rotation = null;
        Access access = null;
        boolean clearFailed = false;
        try {
            synchronized (this) {
                if (closed || !active || !online) return;
                current = vault.retrieve();
                if (current == null) throw new InvalidSession();
            }
            rotation = exchange.rotate(current);
            synchronized (this) {
                if (closed) return;
                // Commit a completed server rotation even if backgrounded during the request.
                vault.store(rotation.next);
                if (active && online) access = rotation.access;
            }
        } catch (InvalidSession invalid) {
            synchronized (this) {
                closed = true;
                try { vault.clear(); }
                catch (Exception failure) { clearFailed = true; }
            }
        } catch (Exception unavailable) {
            // Do not forward a transport exception containing credentials.
            access = null;
        } finally {
            if (current != null) Arrays.fill(current, (byte) 0);
            if (rotation != null && rotation.next != null) Arrays.fill(rotation.next, (byte) 0);
            synchronized (this) {
                pending = null;
                if (access != null && !closed && active && online) flight.complete(access);
                else flight.completeExceptionally(new IllegalStateException(clearFailed ? "Clear failed" : "Session unavailable"));
            }
        }
    }

    // Terminal for this instance. Run on an IO thread. No server revocation exists here.
    synchronized void logout() throws Exception {
        closed = true;
        if (pending != null) pending.cancel(false);
        vault.clear();
    }
}
