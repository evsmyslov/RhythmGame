package android.os;

public class Handler {
    private final Looper queue;
    public Handler(Looper queue) { this.queue = queue; }
    public boolean post(Runnable task) { return queue.add(task); }
}
