package app.pulsewake.mobile;

import android.net.Uri;
import android.os.Looper;
import android.system.ErrnoException;
import android.system.OsConstants;
import android.webkit.WebView;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import org.json.JSONObject;

// Only the app's picker, destination and Android framework calls are simulated.
// The real port callback, Base64 blocks, temporary files and copy loop run on the JVM.
class GameAssets {
    static boolean isLocal(Uri uri) { return true; }
}

class MainActivity {
    File cache;
    final List<String> pickers = new ArrayList<>();
    final Map<String, ByteArrayOutputStream> files = new HashMap<>();
    File getCacheDir() { return cache; }
    MainActivity getContentResolver() { return this; }
    void chooseExportDocument(Mp3Export owner, String id, String name) { pickers.add(id); }
    OutputStream openOutputStream(Uri uri, String mode) throws IOException {
        if (uri.getPath().equals("/full")) throw new IOException(new ErrnoException(OsConstants.ENOSPC));
        if (uri.getPath().equals("/memory")) throw new IOException(new ErrnoException(OsConstants.ENOMEM));
        ByteArrayOutputStream file = new ByteArrayOutputStream();
        files.put(uri.getPath(), file);
        return file;
    }
}

public class ExportTest {
    final WebView view = new WebView();
    final MainActivity app = new MainActivity();
    final Mp3Export export;

    ExportTest(File cache) {
        app.cache = cache;
        export = new Mp3Export(app, view);
        export.setForeground(true);
        Looper.io.drain();
    }

    void send(String id, String type, byte[] bytes) throws Exception {
        JSONObject msg = new JSONObject().put("type", type).put("id", id);
        if (type.equals("begin")) msg.put("filename", id + ".mp3").put("size", bytes.length);
        if (type.equals("chunk")) msg.put("bytes", Base64.getEncoder().encodeToString(bytes));
        view.port.send(msg.toString());
        Looper.io.drain();
    }

    void stage(String id, byte[] bytes) throws Exception {
        send(id, "begin", bytes);
        for (int i = 0; i < bytes.length; i += 49152) {
            send(id, "chunk", Arrays.copyOfRange(bytes, i, Math.min(bytes.length, i + 49152)));
        }
        send(id, "save", null);
    }

    void expect(String id, String status) throws Exception {
        Looper.io.drain();
        Looper.main.drain();
        JSONObject reply = new JSONObject(view.port.replies.get(view.port.replies.size() - 1));
        assert id.equals(reply.getString("id")) && status.equals(reply.getString("status")) : reply;
    }

    int staged() { return app.cache.list((dir, name) -> name.startsWith("pulsewake-mp3-") && name.endsWith(".tmp")).length; }

    static byte[] track(int seed, int length) {
        byte[] bytes = new byte[length];
        new Random(seed).nextBytes(bytes);
        bytes[0] = 'I'; bytes[1] = 'D'; bytes[2] = '3';
        return bytes;
    }

    public static void main(String[] args) throws Exception {
        ExportTest test = new ExportTest(new File(args[0]));
        Path other = Path.of(args[0], "other.tmp");
        byte[] a = track(7, 65536), b = track(9, 99001);
        if (args[1].equals("interrupted")) {
            Files.writeString(other, "unchanged");
            test.send("old", "begin", a);
            test.send("old", "chunk", Arrays.copyOf(a, 49152));
            assert test.staged() == 1;
            return; // Process goes away without Activity.onDestroy().
        }
        int leftovers = test.staged();
        test.send("cut", "begin", a);
        test.send("cut", "chunk", Arrays.copyOf(a, 49152));
        test.send("cut", "cancel", null);
        test.expect("cut", "cancelled");

        // Delay the UI queue until cancellation has run on the transfer queue.
        test.stage("late", a);
        test.send("late", "cancel", null);
        test.stage("next", b);
        test.send("late", "chunk", Arrays.copyOfRange(a, 49152, a.length));
        test.export.documentPicked("late", Uri.parse("content://files/stale"), false);
        Looper.io.drain();
        Looper.main.drain();
        test.export.documentPicked("next", Uri.parse("content://files/next"), false);
        test.expect("next", "ok");
        assert test.app.files.size() == 1;
        assert Arrays.equals(test.app.files.get("/next").toByteArray(), b);
        System.out.println("Restart leftovers=" + leftovers + ", opened pickers=" + test.app.pickers + ", next bytes=" + b.length);
        assert test.app.pickers.equals(List.of("next")) : test.app.pickers;
        assert leftovers == 0;
        assert Files.readString(other).equals("unchanged");
        assert test.staged() == 0;

        test.stage("back", b);
        Looper.main.drain();
        test.export.documentPicked("back", null, false);
        test.expect("back", "cancelled");
        assert test.staged() == 0;
        test.stage("full", a);
        Looper.main.drain();
        test.export.documentPicked("full", Uri.parse("content://files/full"), false);
        test.expect("full", "space");
        assert test.staged() == 0;
        test.stage("oom", b);
        Looper.main.drain();
        test.export.documentPicked("oom", Uri.parse("content://files/memory"), false);
        test.expect("oom", "memory");
        assert test.staged() == 0;

        test.export.setForeground(false);
        test.stage("hidden", a);
        Looper.main.drain();
        test.send("hidden", "cancel", null);
        test.export.setForeground(true);
        assert !test.app.pickers.contains("hidden");
        test.export.setForeground(false);
        test.stage("again", a);
        Looper.main.drain();
        assert !test.app.pickers.contains("again");
        test.export.setForeground(true);
        test.export.setForeground(false);
        test.export.setForeground(true);
        assert Collections.frequency(test.app.pickers, "again") == 1;
        Looper.main.drain();
        test.export.documentPicked("again", Uri.parse("content://files/again"), false);
        test.expect("again", "ok");
        assert Arrays.equals(test.app.files.get("/again").toByteArray(), a);
        test.stage("closing", b);
        ExportTest another = new ExportTest(test.app.cache);
        assert another.staged() == 1 : "second bridge must not remove a live transfer";
        another.export.close();
        test.export.close();
        Looper.io.drain();
        Looper.main.drain();
        assert test.staged() == 0;
        assert !test.app.pickers.contains("closing");
        System.out.println("Picker cancellation, ENOSPC, ENOMEM, background, retry and close passed");
    }
}
