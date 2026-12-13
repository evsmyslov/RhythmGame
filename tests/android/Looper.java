package android.os;

public class Looper extends java.util.ArrayDeque<Runnable> {
    public static final Looper main = new Looper(), io = new Looper();
    public static Looper getMainLooper() { return main; }
    public void drain() { while (!isEmpty()) remove().run(); }
}
