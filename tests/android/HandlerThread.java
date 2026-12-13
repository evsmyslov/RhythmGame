package android.os;

public class HandlerThread {
    public HandlerThread(String name) {}
    public void start() {}
    public Looper getLooper() { return Looper.io; }
    public void quitSafely() {}
}
