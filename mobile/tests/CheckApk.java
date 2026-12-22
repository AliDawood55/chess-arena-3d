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
            try (InputStream stream = apk.getInputStream(apk.getEntry(web+"native-profile.json"))) {
                if (!new String(stream.readAllBytes()).equals("{\"mode\":\"bundled\"}"))
                    throw new IOException("Unexpected profile");
            }
            System.out.println("Bundled APK has 14 models and no named engine payloads");
        }
    }
}
