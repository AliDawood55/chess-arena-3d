package com.royalarena.chess;

import static org.junit.Assert.*;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Test;

public class SessionTest {
    static final class Fake implements NativeSession.Vault {
        byte[] value = {1};
        int writes;
        public byte[] retrieve() { return value == null ? null : value.clone(); }
        public void store(byte[] credential) { value = credential.clone(); writes++; }
        public void clear() { value = null; }
    }
    private final Fake vault = new Fake();
    private final ArrayDeque<Runnable> tasks = new ArrayDeque<>();
    private NativeSession.Rotation next() {
        return new NativeSession.Rotation(new byte[]{2},new NativeSession.Access("mock",42));
    }
    private NativeSession session(NativeSession.Exchange transport) {
        NativeSession s=new NativeSession(vault,transport,tasks::add);
        s.availability(true,true);
        return s;
    }

    @Test public void simultaneousRefreshSharesRotation() {
        NativeSession s=session(bytes->next());
        var first=s.refresh();
        var second=s.refresh();
        assertEquals(1,tasks.size());
        tasks.remove().run();
        assertSame(first.join(),second.join());
        assertEquals(1,vault.writes);
        assertArrayEquals(new byte[]{2},vault.value);
    }

    @Test public void ambiguousFailureRequiresNewLogin() {
        AtomicInteger count=new AtomicInteger();
        NativeSession s=session(bytes->{
            if(count.incrementAndGet()==1) throw new IOException("mock transport");
            return next();
        });
        var failure=s.refresh();
        tasks.remove().run();
        assertTrue(failure.isCompletedExceptionally());
        assertNull(vault.value);
        s.availability(true,true);
        assertTrue(s.refresh().isCompletedExceptionally());
        assertTrue(tasks.isEmpty());
        assertEquals(1,count.get());
    }

    @Test public void rejectedRefreshClearsAndCloses() {
        NativeSession s=session(bytes->{throw new NativeSession.InvalidSession();});
        var failure=s.refresh();
        tasks.remove().run();
        assertTrue(failure.isCompletedExceptionally());
        assertNull(vault.value);
        assertTrue(s.refresh().isCompletedExceptionally());
    }

    @Test public void queuedWorkStopsOnBackground() {
        NativeSession s=session(bytes->next());
        var result=s.refresh();
        s.availability(false,true);
        tasks.remove().run();
        assertTrue(result.isCompletedExceptionally());
        assertEquals(0,vault.writes);
    }

    @Test public void lateRotationCannotUndoLogout() throws Exception {
        CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);
        NativeSession s=session(new NativeSession.Exchange(){
            public void revoke(byte[] ignored) {}
            public NativeSession.Rotation rotate(byte[] bytes) throws Exception {
            entered.countDown();
            if(!release.await(5,TimeUnit.SECONDS)) throw new TimeoutException();
            return next();
            }
        });
        var old=s.refresh();
        Thread worker=new Thread(tasks.remove());
        worker.start();
        try {
            assertTrue(entered.await(5,TimeUnit.SECONDS));
            s.logout();
        } finally { release.countDown(); worker.join(5000); }
        assertFalse(worker.isAlive());
        assertTrue(old.isCompletedExceptionally());
        assertNull(vault.value);
        assertEquals(0,vault.writes);
        s.availability(true,true);
        assertTrue(s.refresh().isCompletedExceptionally());
    }
}
