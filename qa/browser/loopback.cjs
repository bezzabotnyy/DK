// Локальный origin нужен браузерам для Geolocation и Web Crypto без HTTPS.
import("node:net").then(net => {
  net.createServer(client => {
    const upstream = net.connect(80, "frontend");
    client.pipe(upstream).pipe(client);
    client.on("error", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    client.on("close", () => upstream.destroy());
  }).listen(8080, "127.0.0.1");
});
