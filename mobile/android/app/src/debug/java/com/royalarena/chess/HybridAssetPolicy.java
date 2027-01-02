package com.royalarena.chess;

/** Classify only canonical paths, never expose arbitrary packaged files. */
final class HybridAssetPolicy {
    enum Route { LOCAL, API, DENY }
    static final String USB_ORIGIN="https://127.0.0.1:8445";
    static boolean validOrigin(String origin) {
        return USB_ORIGIN.equals(origin)||"https://192.168.0.105:8446".equals(origin)||StagingOrigin.valid(origin);
    }
    static Route route(String path,String method,boolean mainFrame) {
        if(path==null||path.length()>2048||path.contains("%")||path.contains("..")||path.indexOf(92)>=0)return Route.DENY;
        if(!mainFrame&&("GET".equals(method)||"POST".equals(method))&&
           path.matches("/api/v1/[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*"))return Route.API;
        if(!"GET".equals(method))return Route.DENY;
        if("/".equals(path)||"/index.html".equals(path))return Route.LOCAL;
        if(mainFrame)return Route.DENY;
        if(path.matches("/assets/[A-Za-z0-9_.-]+[.](js|css)")||
           path.matches("/icons/(apple-touch-icon|icon-192|icon-512|maskable-512)[.]png")||
           "/court.webp".equals(path)||
           path.matches("/models/royal/(manifest[.]json|(board|hall|[wb][prnbqk])[.]glb)")||
           path.matches("/models/shop/(manifest[.]json|[a-z0-9-]{1,40}[.](glb|png))"))return Route.LOCAL;
        return Route.DENY;
    }
    static String asset(String path) {
        return "hybrid/"+("/".equals(path)?"index.html":path.substring(1));
    }
    static String mime(String path) {
        if(path.endsWith(".js"))return "text/javascript";
        if(path.endsWith(".css"))return "text/css";
        if(path.endsWith(".json"))return "application/json";
        if(path.endsWith(".png"))return "image/png";
        if(path.endsWith(".webp"))return "image/webp";
        if(path.endsWith(".glb"))return "model/gltf-binary";
        return "text/html";
    }
}
