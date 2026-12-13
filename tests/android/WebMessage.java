package android.webkit;

public class WebMessage {
    private final String data;
    public WebMessage(String data, WebMessagePort... ports) { this.data = data; }
    public String getData() { return data; }
}
