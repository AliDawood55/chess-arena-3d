package com.royalarena.chess;

import com.google.gson.JsonObject;
import java.util.concurrent.*;
import static com.royalarena.chess.MobileApi.*;

/** One server ticket. Poll after interruption. Never synthesize or replay a mutation. */
final class SearchTicket implements AutoCloseable {
    private final MobileApi api;
    private final NativeSession session;
    private final Executor worker;
    private final String id, competition, control;
    private Cancel current;
    private boolean joined,cancelling,closed;

    SearchTicket(MobileApi api,NativeSession session,Executor worker,String id,String competition,String control){
        if(!uuid(id))throw new IllegalArgumentException();
        this.api=api;this.session=session;this.worker=worker;
        this.id=id;this.competition=competition;this.control=control;
    }
    synchronized CompletableFuture<JsonObject> request(Op op){
        if(closed || (op!=Op.JOIN && op!=Op.STATUS && op!=Op.CANCEL)
          || (op==Op.JOIN && joined) || (op==Op.CANCEL && cancelling))
            throw new IllegalStateException();
        if(current!=null){
            if(op!=Op.CANCEL)throw new IllegalStateException();
            current.cancel();
        }
        Cancel job=current=new Cancel();
        JsonObject data=null;
        if(op==Op.JOIN){joined=true;data=object("requestId",id,"competition",competition,"timeControl",control);}
        if(op==Op.CANCEL){cancelling=true;data=object("requestId",id);}
        JsonObject input=data;
        CompletableFuture<JsonObject> result=new CompletableFuture<>();
        session.access().whenCompleteAsync((access,error)->{
            JsonObject response=null;
            try{
                if(error==null){
                    response=api.game(op,op==Op.STATUS?id:null,access.token,input,job);
                    check(text(response,"competition").equals(competition) && text(response,"timeControl").equals(control));
                }
            }catch(Exception failed){error=failed;}
            synchronized(this){
                if(current!=job){result.cancel(false);return;}
                current=null;
                if(error!=null)result.completeExceptionally(error);
                else {
                    closed=!"waiting".equals(response.get("state").getAsString());
                    result.complete(response);
                }
            }
        },worker);
        return result;
    }
    public synchronized void close(){closed=true;if(current!=null)current.cancel();current=null;}
}
