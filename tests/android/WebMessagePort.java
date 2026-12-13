package android.webkit;

import android.os.Handler;

public class WebMessagePort {
    public abstract static class WebMessageCallback {
        public abstract void onMessage(WebMessagePort source, WebMessage message);
    }
    public final java.util.List<String> replies = new java.util.ArrayList<>();
    private WebMessageCallback callback;
    private Handler queue;
    public void setWebMessageCallback(WebMessageCallback value, Handler handler) { callback = value; queue = handler; }
    public void send(String data) { queue.post(() -> callback.onMessage(this, new WebMessage(data))); }
    public void postMessage(WebMessage message) { replies.add(message.getData()); }
    public void close() {}
}
