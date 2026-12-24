package com.royalarena.chess;

import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;
import com.google.gson.*;
import static com.royalarena.chess.MobileApi.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** One owner per vault. Only sanitized envelopes may leave this class. */
final class NativeExchange {
    private final MobileApi api;
    private final NativeSession.Vault vault;
    private NativeSession session;
    private boolean foreground=true;
    private long epoch;
    private static final Pattern SECRET=Pattern.compile("(?i)m[ar]_[0-9a-f]{64}");
    private static final Pattern KEY=Pattern.compile("(?i)accesstoken|refreshtoken|sessionid|familyid|accesshash|tokenhash|passwordhash|authorization|cookie|setcookie|password|currentpassword|newpassword");

    NativeExchange(MobileApi api,NativeSession.Vault vault){this.api=api;this.vault=vault;}
    synchronized void active(boolean value){
        foreground=value;
        if(!value)epoch++;
        if(session!=null)session.availability(value,value);
    }
    private synchronized NativeSession.Access access()throws Exception {
        check(foreground);
        if(session==null){
            byte[] stored=vault.retrieve();
            if(stored==null)throw new Failure(401);
            Arrays.fill(stored,(byte)0);
            session=new NativeSession(vault,api,Runnable::run);
            session.availability(true,true);
        }
        try{return session.access().get();}
        catch(ExecutionException failed){session=null;throw new Failure(401);}
    }
    private synchronized void clear()throws Exception{
        epoch++;
        session=null;
        vault.clear();
    }
    private synchronized JsonObject login(Op op,JsonObject data,Cancel cancel)throws Exception {
        check(foreground);
        byte[] stored=vault.retrieve();
        if(stored!=null){Arrays.fill(stored,(byte)0);throw new Failure(409);}
        JsonObject profile=new JsonObject();
        var issued=api.issue(op,data,cancel,profile);
        try{
            profile(profile);safe(profile);cancel.checkActive();
            vault.store(issued.next);
            cancel.checkActive();
            session=new NativeSession(vault,api,Runnable::run);
            session.restore(issued.access);
            epoch++;
            return profile;
        }catch(Exception failed){
            try{clear();}finally{api.revoke(issued.next);}
            throw failed;
        }finally{Arrays.fill(issued.next,(byte)0);}
    }
    private synchronized void logout(Cancel cancel)throws Exception {
        byte[] secret=vault.retrieve();
        if(secret==null)throw new Failure(401);
        try{
            api.fetch(new Request(Op.LOGOUT,null,null,object("refreshToken",new String(secret,UTF_8))),cancel);
        }finally{Arrays.fill(secret,(byte)0);clear();}
    }
    static void safe(JsonElement value)throws IOException{
        if(value.isJsonObject()){
            for(var pair:value.getAsJsonObject().entrySet()){
                String key=pair.getKey();
                check(!KEY.matcher(key.replace("_","").replace("-","")).matches()&&!SECRET.matcher(key).find());
                safe(pair.getValue());
            }
        }else if(value.isJsonArray()){
            for(var item:value.getAsJsonArray())safe(item);
        }else if(!value.isJsonNull())check(!SECRET.matcher(value.getAsString()).find());
    }
    static void profile(JsonObject p)throws IOException{
        keys(p,"id","email","username","avatar","createdAt","emailVerified");
        check(uuid(text(p,"id")) && p.get("emailVerified").isJsonPrimitive()
              && p.getAsJsonPrimitive("emailVerified").isBoolean());
        text(p,"email");text(p,"username");time(p,"createdAt");
        if(!p.get("avatar").isJsonNull())text(p,"avatar");
    }
    static JsonObject result(int status,JsonElement value)throws IOException{
        safe(value);
        String json=value.isJsonNull()?null:value.toString();
        check(json==null||json.getBytes(UTF_8).length<=2097152);
        JsonObject reply=object("body",json);
        reply.addProperty("status",status);return reply;
    }
    static JsonObject error(int status){
        if(!Arrays.asList(400,401,403,404,405,409,413,415,429,500,502,503,504).contains(status))status=503;
        String message=switch(status){
            case 401 -> "Sign in again"; case 403 -> "Not allowed";
            case 409 -> "Request conflict"; case 429 -> "Too many requests";
            case 400,413,415 -> "Invalid request"; case 404 -> "Not found";
            default -> "Service temporarily unavailable";
        };
        JsonObject error=object("body",object("message",message).toString());error.addProperty("status",status);return error;
    }
    JsonObject request(JsonObject input,Cancel cancel)throws Exception{
        keys(input,"operation","params","body","deadlineMs");
        int ms=version(input,"deadlineMs");check(ms>0&&ms<=60000);
        Op op=Op.named(text(input,"operation"));
        JsonObject params=input.getAsJsonObject("params");
        String id=null;
        if(op==Op.LEADERBOARD)keys(params,"limit","offset");
        else if(op==Op.STATUS){keys(params,"requestId");id=text(params,"requestId");}
        else if(op.monthlyMonth()){keys(params,"month");id=text(params,"month");check(month(id));}
        else if(op.route.contains("#")){
            if(op==Op.SNAPSHOT&&params.has("knownVersion"))keys(params,"gameId","knownVersion");
            else keys(params,"gameId");
            id=text(params,"gameId");
        }else keys(params);
        JsonObject body=input.get("body").isJsonNull()?null:input.getAsJsonObject("body");
        check(op.read()==(body==null));
        if(body!=null)check(body.toString().getBytes(UTF_8).length<=16384);
        cancel.checkActive();
        if(op==Op.LOGIN||op==Op.REGISTER)return result(op.success(),login(op,body,cancel));
        if(op==Op.LOGOUT){keys(body);logout(cancel);return result(204,JsonNull.INSTANCE);}
        long stamp;
        synchronized(this){stamp=epoch;}
        String bearer=op.auth()?null:access().token;
        Request req=new Request(op,id,bearer,body,params);
        boolean terminal=op.success()==204;
        JsonElement output;
        try{
            output=switch(op){
                case CREATE,REDEEM,MOVE,PRESS,RESIGN,SNAPSHOT,JOIN,CANCEL,STATUS -> api.game(req,id,body,cancel);
                default -> api.fetch(req,cancel);
            };
        }catch(Failure failure){
            // Do not clear a newer login or a concurrently rotated bearer.
            if(terminal&&failure.status>=500)invalidate(stamp);
            if(failure.status==401&&bearer!=null)reject(stamp,bearer);
            throw failure;
        }catch(IOException uncertain){
            if(terminal)invalidate(stamp);
            throw uncertain;
        }
        synchronized(this){
            check(stamp==epoch&&foreground);
            if(terminal)clear();
        }
        if(op.success()==202){
            keys(output.getAsJsonObject(),"accepted");
            check(new JsonPrimitive(true).equals(output.getAsJsonObject().get("accepted")));
        }else if(!terminal){
            if(op==Op.LIST||op==Op.OPEN){
                check(output.isJsonArray());
                for(JsonElement game:output.getAsJsonArray())check(uuid(text(game.getAsJsonObject(),"id")));
            }else{
                JsonObject o=output.getAsJsonObject();
                switch(op){
                    case EMAIL,ME,AVATAR -> profile(o);
                    case BOARDS,SELECT -> {text(o,"selectedId");check(o.get("boards").isJsonArray());}
                    case PROGRESSION -> check(o.get("rewards").isJsonObject()&&o.get("achievements").isJsonArray());
                    case LEADERBOARD -> check(o.get("players").isJsonArray()&&version(o,"limit")==version(params,"limit")&&version(o,"offset")==version(params,"offset"));
                    case PLAYERS -> {keys(o,"white","black");text(o.getAsJsonObject("white"),"username");}
                    case PREVIEW -> {text(o,"username");text(o,"timeControl");}
                    case MONTHLY_CURRENT -> {keys(o,"month");check(o.get("month").isJsonNull()||month(text(o,"month")));}
                    case MONTHLY_VIEW,MONTHLY_OWN,MONTHLY_ACT,MONTHLY_READY,MONTHLY_APPEAL -> {
                        check(id.equals(text(o,"month")));text(o,"phase");text(o,"rulesVersion");
                        if(op!=Op.MONTHLY_VIEW)check(o.get("fixtures").isJsonArray()&&o.has("entry"));
                    }
                    case MONTHLY_STANDINGS -> {check(o.get("groups").isJsonArray());}
                    default -> {}
                }
            }
        }
        return result(op.success(),output);
    }
    private synchronized void reject(long stamp,String bearer)throws Exception{
        if(stamp==epoch&&session!=null&&session.current(bearer))clear();
    }
    private synchronized void invalidate(long stamp)throws Exception{if(stamp==epoch)clear();}
    // Forward only hints. The shared room controller owns reconnection and snapshots.
    void events(String game,Cancel job,ScheduledExecutorService timer,LiveGame.Event listener)throws Exception{
        var credential=access();
        var parser=new LiveGame.Parser(listener);
        var watch=timer.scheduleWithFixedDelay(()->{
            if(System.nanoTime()-parser.last>TimeUnit.SECONDS.toNanos(22)
                || System.currentTimeMillis()>=credential.expiresAt-15000)job.cancel();
        },1,1,TimeUnit.SECONDS);
        try{api.stream(game,credential.token,parser,job);}
        finally{watch.cancel(false);}
    }
}
