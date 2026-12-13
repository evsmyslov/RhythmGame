// A real loopback response, outside Chromium's PSS. Trust only this ephemeral
// server key in the throwaway browser. No proxy, public URLs or machine CA.
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:https";

export async function directAudio(bytes, origin, withLength) {
  const pem = execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1", "-days", "1",
    "-keyout", "-", "-out", "-"], { stdio: ["ignore", "pipe", "pipe"] });
  const cert = pem.subarray(pem.indexOf("-----BEGIN CERTIFICATE-----"));
  const key = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
  const hash = createHash("sha256").update(key).digest("base64");
  const half = Promise.withResolvers(), closed = Promise.withResolvers();
  const server = createServer({ key: pem, cert }, (request, response) => {
    const stall = request.url === "/stall.wav";
    if (request.method !== "GET" || request.headers.origin !== origin || (!stall && request.url !== "/track.wav")) {
      return response.writeHead(404).end();
    }
    response.writeHead(200, {
      "Access-Control-Allow-Origin": origin, "Cache-Control": "no-store", "Content-Type": "audio/wav",
      ...(withLength ? { "Content-Length": bytes.length } : {})
    });
    if (!stall) return response.end(bytes);
    response.once("close", () => closed.resolve());
    response.write(bytes.subarray(0, Math.floor(bytes.length / 2)), () => half.resolve());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    args: ["--ignore-certificate-errors-spki-list=" + hash],
    origin: "https://127.0.0.1:" + server.address().port,
    half: half.promise, closed: closed.promise,
    close() { server.close(); server.closeAllConnections(); }
  };
}
