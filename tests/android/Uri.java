package android.net;

public class Uri {
    private java.net.URI url;
    public static Uri parse(String src) { Uri u = new Uri(); u.url = java.net.URI.create(src); return u; }
    public String getPath() { return url.getPath(); }
    public String getScheme() { return url.getScheme(); }
}
