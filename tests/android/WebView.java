package android.webkit;

public class WebView {
    public final WebMessagePort port = new WebMessagePort();
    public WebMessagePort[] createWebMessageChannel() { return new WebMessagePort[] { port, new WebMessagePort() }; }
    public void evaluateJavascript(String code, java.util.function.Consumer<String> done) { done.accept(null); }
    public String getUrl() { return "https://appassets.androidplatform.net/index.html"; }
    public void postWebMessage(WebMessage message, android.net.Uri origin) {}
}
