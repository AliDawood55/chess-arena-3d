import java.io.*;
import java.util.zip.*;

class CheckApk {
    public static void main(String[] args) throws Exception {
        try (ZipFile apk = new ZipFile(args[0])) {
            String web = "assets/public/";
            for (String file : new String[]{"index.html", "native-shell.js", "native-profile.json",
                    "models/royal/board.glb", "models/royal/hall.glb"}) {
                if (apk.getEntry(web + file) == null) throw new IOException("Missing " + file);
            }
            if (apk.stream().filter(e -> e.getName().startsWith(web + "models/royal/")
                    && e.getName().endsWith(".glb")).count() != 14) throw new IOException("GLB inventory");
            if (apk.stream().anyMatch(e -> e.getName().toLowerCase().matches(
                    ".*(stockfish|/engine/|\\.wasm|\\.nnue).*"))) throw new IOException("Unexpected engine");
            var entries=apk.entries();
            java.util.Set<String> seen=new java.util.HashSet<>();
            while(entries.hasMoreElements()){
                var entry=entries.nextElement();
                String path=entry.getName();
                if(!seen.add(path))throw new IOException("Duplicate APK entry");
                if(entry.isDirectory())continue;
                if(path.startsWith("lib/"))throw new IOException("Unreviewed native library");
                if(entry.getSize()<0 || entry.getSize()>32*1024*1024)throw new IOException("Unexpected entry size");
                try(InputStream bytes=apk.getInputStream(entry)){
                    String body=new String(bytes.readAllBytes(),java.nio.charset.StandardCharsets.ISO_8859_1);
                    if(body.contains("\0asm\1\0\0\0") || body.contains("AGFzbQEAAA")
                      || body.contains("Stockfish is free software") || body.contains("EvalFileDefaultName"))
                        throw new IOException("Possible embedded engine");
                    if(path.startsWith(web)){
                        String asset=path.substring(web.length());
                        if(!asset.matches("index[.]html|court[.]webp|icons/(apple-touch-icon|icon-192|icon-512|maskable-512)[.]png|native-profile[.]json|native-shell[.]js|cordova(_plugins)?[.]js|assets/[a-zA-Z0-9_.-]+[.](js|css)|models/royal/(manifest[.]json|(board|hall|[wb][qrbknp])[.]glb)"))
                            throw new IOException("Unreviewed web file");
                        if(body.startsWith("PK\3\4")||body.startsWith("\037\213")||body.startsWith("\177ELF"))
                            throw new IOException("Unexpected packed asset");
                    }
                }
            }
            try (InputStream stream = apk.getInputStream(apk.getEntry(web+"native-profile.json"))) {
                if (!new String(stream.readAllBytes()).equals("{\"mode\":\"bundled\"}"))
                    throw new IOException("Unexpected profile");
            }
            System.out.println("Bundled APK has 14 models and no recognized engine payloads");
        }
    }
}
