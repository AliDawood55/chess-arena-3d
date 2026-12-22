package com.royalarena.chess;

import com.google.gson.*;
import com.google.gson.stream.*;
import java.io.*;
import java.nio.*;
import java.time.Instant;
import java.util.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Private native protocol. Only the typed operation may select a path or method. */
final class MobileApi implements NativeSession.Exchange {
    enum Op {
        LOGIN("auth/login"), REFRESH("auth/refresh"), LOGOUT("auth/logout"),
        CREATE("games"), REDEEM("invitations/redeem"), SNAPSHOT("games/#"),
        MOVE("games/#/moves"), PRESS("games/#/clock/press"), RESIGN("games/#/resign"),
        JOIN("matchmaking/join"), CANCEL("matchmaking/cancel"), STATUS("matchmaking/#"),
        EVENTS("games/#/events");
        final String route;
        Op(String route) { this.route = route; }
        boolean read() { return this==SNAPSHOT || this==STATUS || this==EVENTS; }
        boolean auth() { return this==LOGIN || this==REFRESH || this==LOGOUT; }
    }

    static final class Failure extends IOException {
        final int status;
        Failure(int status) { super("Mobile request failed"); this.status=status; }
    }

    static final class Request {
        final Op op;
        final String path, method, bearer;
        final byte[] body;
        Request(Op op,String id,String access,JsonObject data) throws IOException {
            check(op.route.contains("#") ? uuid(id) : id==null);
            check(op.auth() ? access==null : access!=null && access.matches("ma_[a-f0-9]{64}"));
            check(op.read()==(data==null));
            this.op=op;
            method=op.read()?"GET":"POST";
            path="/api/v1/mobile/"+op.route.replace("#",id==null?"":id);
            bearer=access;
            if(data!=null) validateBody(op,data);
            body=data==null?null:data.toString().getBytes(UTF_8);
            check(body==null || body.length<=16384);
        }
    }
    interface Sink { void chunk(byte[] bytes,int length) throws IOException; }
    interface Transport {
        void execute(Request request, Sink response, Cancel cancel) throws IOException;
    }
    static final class Cancel {
        private boolean cancelled;
        private final Set<Runnable> stops=new HashSet<>();
        synchronized void attach(Runnable fn) throws IOException {
            if(cancelled) throw new InterruptedIOException();
            stops.add(fn);
        }
        synchronized void detach(Runnable fn){stops.remove(fn);}
        synchronized void checkActive() throws IOException {
            if(cancelled) throw new InterruptedIOException();
        }
        synchronized void cancel() { cancelled=true; stops.forEach(Runnable::run); stops.clear(); }
    }
    private final Transport transport;
    MobileApi(Transport transport) { this.transport=transport; }
    static boolean uuid(String s) {
        return s!=null && s.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}");
    }
    static void check(boolean ok) throws IOException { if(!ok)throw new IOException("Invalid mobile protocol"); }
    static String text(JsonObject o,String key) throws IOException {
        JsonElement v=o.get(key);
        check(v!=null && v.isJsonPrimitive() && v.getAsJsonPrimitive().isString() && !v.getAsString().isEmpty());
        return v.getAsString();
    }
    static int version(JsonObject o,String key) throws IOException {
        JsonElement v=o.get(key);
        check(v!=null && v.isJsonPrimitive() && v.getAsJsonPrimitive().isNumber() && v.toString().matches("0|[1-9][0-9]{0,9}"));
        long n=v.getAsLong();
        check(n<=Integer.MAX_VALUE);
        return (int)n;
    }
    static long time(JsonObject o,String key) throws IOException {
        try { return Instant.parse(text(o,key)).toEpochMilli(); }
        catch(RuntimeException invalid){throw new IOException("Invalid deadline");}
    }
    static JsonObject object(String... fields) {
        JsonObject o=new JsonObject();
        for(int i=0;i<fields.length;i+=2)o.addProperty(fields[i],fields[i+1]);
        return o;
    }
    static void keys(JsonObject o,String... fields) throws IOException {
        check(o.keySet().equals(new HashSet<>(Arrays.asList(fields))));
    }
    static void queueFields(JsonObject o) throws IOException {
        check(text(o,"competition").matches("casual|ranked"));
        check(text(o,"timeControl").matches("3[+]2|5[+]3|10[+]5|15[+]10"));
    }
    private static void validateBody(Op op,JsonObject o) throws IOException {
        switch(op){
            case LOGIN -> { keys(o,"email","password");text(o,"email");text(o,"password"); }
            case REFRESH,LOGOUT -> { keys(o,"refreshToken");check(text(o,"refreshToken").matches("mr_[a-f0-9]{64}")); }
            case REDEEM -> { keys(o,"token");check(text(o,"token").matches("[a-f0-9]{64}")); }
            case JOIN -> { keys(o,"requestId","competition","timeControl");queueFields(o);check(uuid(text(o,"requestId"))); }
            case CANCEL -> { keys(o,"requestId");check(uuid(text(o,"requestId"))); }
            case CREATE -> {
                check(Arrays.asList("timeControl","clockMode").containsAll(o.keySet()));
                if(o.has("timeControl"))check(text(o,"timeControl").matches("untimed|(3|5|10|15)[+]0|3[+]2|5[+]3|10[+]5|15[+]10"));
                if(o.has("clockMode"))check(text(o,"clockMode").matches("manual|automatic"));
            }
            case PRESS,RESIGN -> {keys(o,"expectedVersion");check(version(o,"expectedVersion")<Integer.MAX_VALUE);}
            case MOVE -> {
                if(o.has("promotion"))check(text(o,"promotion").matches("[qrbn]"));
                check(o.size()==(o.has("promotion")?5:4));
                check(version(o,"expectedVersion")<Integer.MAX_VALUE && uuid(text(o,"clientMoveId")));
                check(text(o,"from").matches("[a-h][1-8]") && text(o,"to").matches("[a-h][1-8]"));
            }
            default -> throw new IOException("Unexpected request body");
        }
    }
    // Reject malformed UTF-8, duplicate properties, deep nesting and trailing values.
    static JsonObject parse(byte[] raw) throws IOException {
        try {
            String json=UTF_8.newDecoder().decode(ByteBuffer.wrap(raw)).toString();
            JsonReader reader=new JsonReader(new StringReader(json));
            reader.setStrictness(Strictness.STRICT);
            JsonElement result=value(reader,0);
            check(reader.peek()==JsonToken.END_DOCUMENT && result.isJsonObject());
            return result.getAsJsonObject();
        } catch(Exception invalid) { throw new IOException("Invalid JSON"); }
    }
    private static JsonElement value(JsonReader in,int depth) throws IOException {
        check(depth<=24);
        switch(in.peek()){
            case BEGIN_OBJECT -> {
                JsonObject o=new JsonObject(); in.beginObject();
                while(in.hasNext()){ String k=in.nextName();check(!o.has(k));o.add(k,value(in,depth+1)); }
                in.endObject();return o;
            }
            case BEGIN_ARRAY -> {
                JsonArray a=new JsonArray();in.beginArray();
                while(in.hasNext())a.add(value(in,depth+1));
                in.endArray();return a;
            }
            default -> { return JsonParser.parseReader(in); }
        }
    }
    private JsonObject send(Request request,Cancel cancel) throws IOException {
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        cancel.checkActive();
        transport.execute(request,(b,n)->{
            cancel.checkActive();
            check(n>=0 && n<=b.length && n<=1048576-bytes.size());
            bytes.write(b,0,n);
        },cancel);
        cancel.checkActive();
        if(request.op==Op.LOGOUT){check(bytes.size()==0);return new JsonObject();}
        return parse(bytes.toByteArray());
    }
    JsonObject game(Op op,String id,String access,JsonObject data,Cancel cancel) throws IOException {
        check(!op.auth() && op!=Op.EVENTS);
        JsonObject o=send(new Request(op,id,access,data),cancel);
        if(op==Op.STATUS || op==Op.JOIN || op==Op.CANCEL){
            keys(o,"requestId","state","timeControl","competition","expiresAt","gameId");
            check(text(o,"requestId").equals(id==null?text(data,"requestId"):id));
            queueFields(o);time(o,"expiresAt");
            String state=text(o,"state");
            check(state.matches("waiting|matched|cancelled|expired"));
            check(state.equals("matched")?uuid(text(o,"gameId")):o.get("gameId").isJsonNull());
        } else {
            JsonObject g=o;
            if(op==Op.CREATE){
                keys(o,"game","invitation");
                check(o.get("invitation").isJsonObject() && o.get("game").isJsonObject());
                JsonObject invite=o.getAsJsonObject("invitation");
                check(text(invite,"token").matches("[a-f0-9]{64}"));time(invite,"expiresAt");
                g=o.getAsJsonObject("game");
            }
            check(uuid(text(g,"id")) && (id==null || id.equals(text(g,"id"))));
            version(g,"version");
            check(text(g,"state").matches("active|waiting|finished") && text(g,"myColor").matches("w|b"));
            text(g,"fen");text(g,"initialFen");
            check(g.has("moves") && g.get("moves").isJsonArray());
            for(JsonElement move:g.getAsJsonArray("moves")){
                check(move.isJsonObject());JsonObject m=move.getAsJsonObject();
                check(text(m,"from").matches("[a-h][1-8]") && text(m,"to").matches("[a-h][1-8]"));
                text(m,"san");
                if(m.has("promotion"))check(text(m,"promotion").matches("[qrbn]"));
            }
        }
        return o;
    }
    void stream(String game,String access,Sink sink,Cancel cancel) throws IOException {
        cancel.checkActive();
        transport.execute(new Request(Op.EVENTS,game,access,null),sink,cancel);
    }
    private NativeSession.Rotation issue(Op op,JsonObject input) throws IOException {
        JsonObject o=send(new Request(op,null,null,input),new Cancel());
        if(op==Op.LOGIN){
            JsonElement u=o.remove("user");
            check(u!=null && u.isJsonObject() && uuid(text(u.getAsJsonObject(),"id")));
            text(u.getAsJsonObject(),"email");text(u.getAsJsonObject(),"username");
        }
        keys(o,"sessionId","accessToken","refreshToken","accessExpiresAt","refreshExpiresAt","absoluteExpiresAt");
        String proof=text(o,"refreshToken"), token=text(o,"accessToken");
        long expires=time(o,"accessExpiresAt"),refresh=time(o,"refreshExpiresAt");
        check(uuid(text(o,"sessionId")) && proof.matches("mr_[a-f0-9]{64}") && token.matches("ma_[a-f0-9]{64}"));
        check(expires>System.currentTimeMillis() && expires<=refresh && refresh<=time(o,"absoluteExpiresAt"));
        return new NativeSession.Rotation(proof.getBytes(UTF_8),new NativeSession.Access(token,expires));
    }
    public NativeSession.Rotation login(String email,String password) throws IOException {
        return issue(Op.LOGIN,object("email",email,"password",password));
    }
    public NativeSession.Rotation rotate(byte[] credential) throws IOException {
        return issue(Op.REFRESH,object("refreshToken",new String(credential,UTF_8)));
    }
    public void revoke(byte[] credential) throws IOException {
        send(new Request(Op.LOGOUT,null,null,object("refreshToken",new String(credential,UTF_8))),new Cancel());
    }
}
