package com.example.windows12;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.Enumeration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Небольшой HTTP-сервер для локальных проектов Windows 12.
 *
 * Слушает порт в локальной сети (Wi-Fi), так что проект открывается и на других устройствах в этой сети.
 * Отдаёт только файлы, которые веб-часть явно опубликовала через {@link NativeBridge}.
 * Адрес проекта: http://IP:PORT/ИмяПроекта/index.html
 *
 * Класс не зависит от Android, поэтому его можно проверить и без устройства.
 */
public final class LanServer {

    public static final int PORT = 8080;

    private static final class Asset {
        final byte[] data;
        final String mime;

        Asset(byte[] data, String mime) {
            this.data = data;
            this.mime = mime;
        }
    }

    /** project -> (путь файла -> содержимое) */
    private final Map<String, Map<String, Asset>> projects = new ConcurrentHashMap<>();
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private volatile ServerSocket server;

    /** Запускает сервер. Повторный вызов ничего не делает. */
    public synchronized void start() throws IOException {
        if (server != null) return;
        ServerSocket s = new ServerSocket();
        s.setReuseAddress(true);
        s.bind(new InetSocketAddress(PORT));
        server = s;
        Thread t = new Thread(() -> acceptLoop(s), "w12-lan");
        t.setDaemon(true);
        t.start();
    }

    public boolean isRunning() {
        return server != null;
    }

    private void acceptLoop(ServerSocket s) {
        while (!s.isClosed()) {
            try {
                Socket c = s.accept();
                pool.execute(() -> handle(c));
            } catch (IOException e) {
                break;
            }
        }
    }

    /** Публикует файл проекта. path — путь внутри папки проекта, например "css/style.css". */
    public void publish(String project, String path, byte[] data, String mime) {
        if (!safeSegment(project) || path == null) return;
        String p = path.replace('\\', '/');
        while (p.startsWith("/")) p = p.substring(1);
        for (String seg : p.split("/")) {
            if (seg.equals("..")) return;
        }
        String type = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
        if (type.startsWith("text/") && !type.contains("charset")) type = type + "; charset=utf-8";
        projects.computeIfAbsent(project, k -> new ConcurrentHashMap<>()).put(p, new Asset(data, type));
    }

    /** Убирает проект из раздачи. */
    public void unpublish(String project) {
        projects.remove(project);
    }

    /** JSON с адресом сервера: {"ip":"192.168.0.10","port":8080,"running":true} */
    public String info() {
        String ip = localIPv4();
        return "{\"ip\":\"" + ip + "\",\"port\":" + PORT + ",\"running\":" + isRunning() + "}";
    }

    private static boolean safeSegment(String s) {
        return s != null && !s.isEmpty() && !s.contains("/") && !s.contains("\\") && !s.equals(".") && !s.equals("..");
    }

    /** Адрес устройства в локальной сети (первый не loopback IPv4) */
    static String localIPv4() {
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            if (ifaces != null) {
                for (NetworkInterface ni : Collections.list(ifaces)) {
                    if (!ni.isUp() || ni.isLoopback()) continue;
                    for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                        if (a instanceof Inet4Address && !a.isLoopbackAddress()) return a.getHostAddress();
                    }
                }
            }
        } catch (IOException ignored) {
        }
        return "127.0.0.1";
    }

    private void handle(Socket sock) {
        try (Socket c = sock) {
            c.setSoTimeout(15000);
            BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.ISO_8859_1));
            String requestLine = in.readLine();
            if (requestLine == null) return;
            String line;
            do {
                line = in.readLine();
            } while (line != null && !line.isEmpty());

            String[] parts = requestLine.split(" ");
            if (parts.length < 2) {
                send(c, 400, "Bad Request", "text/plain; charset=utf-8", bytes("400 Bad Request"), false);
                return;
            }
            boolean head = "HEAD".equals(parts[0]);
            if (!"GET".equals(parts[0]) && !head) {
                send(c, 405, "Method Not Allowed", "text/plain; charset=utf-8", bytes("405 Method Not Allowed"), false);
                return;
            }

            String target = parts[1];
            int q = target.indexOf('?');
            if (q >= 0) target = target.substring(0, q);
            String decoded = URLDecoder.decode(target.replace("+", "%2B"), "UTF-8");
            while (decoded.startsWith("/")) decoded = decoded.substring(1);

            int slash = decoded.indexOf('/');
            String project = slash < 0 ? decoded : decoded.substring(0, slash);
            String rest = slash < 0 ? "" : decoded.substring(slash + 1);

            if (project.isEmpty()) {
                send(c, 200, "OK", "text/plain; charset=utf-8", bytes("Windows 12 — локальные проекты. Откройте адрес проекта из приложения."), head);
                return;
            }
            if (slash < 0) {
                // /Проект → /Проект/ (чтобы относительные ссылки в index.html работали)
                send(c, 301, "Moved Permanently", "text/plain; charset=utf-8", bytes("301"), head, "Location: /" + encodePath(project) + "/\r\n");
                return;
            }
            if (rest.isEmpty() || rest.endsWith("/")) rest = rest + "index.html";

            Map<String, Asset> files = projects.get(project);
            Asset a = files == null ? null : files.get(rest);
            if (a == null) {
                send(c, 404, "Not Found", "text/plain; charset=utf-8", bytes("404 Not Found: " + rest), head);
            } else {
                send(c, 200, "OK", a.mime, a.data, head);
            }
        } catch (Exception ignored) {
            // соединение оборвано или запрос некорректен — просто закрываем
        }
    }

    private static String encodePath(String s) {
        try {
            return java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20");
        } catch (java.io.UnsupportedEncodingException e) {
            return s;
        }
    }

    private static byte[] bytes(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    private static void send(Socket c, int code, String status, String mime, byte[] body, boolean head) throws IOException {
        send(c, code, status, mime, body, head, "");
    }

    private static void send(Socket c, int code, String status, String mime, byte[] body, boolean head, String extra) throws IOException {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(code).append(' ').append(status).append("\r\n");
        sb.append("Content-Type: ").append(mime).append("\r\n");
        sb.append("Content-Length: ").append(body.length).append("\r\n");
        sb.append("Cache-Control: no-cache\r\n");
        sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("Connection: close\r\n");
        sb.append(extra == null ? "" : extra);
        sb.append("\r\n");
        OutputStream out = c.getOutputStream();
        out.write(sb.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (!head) out.write(body);
        out.flush();
    }
}
