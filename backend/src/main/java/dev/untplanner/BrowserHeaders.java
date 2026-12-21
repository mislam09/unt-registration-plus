package dev.untplanner;

import jakarta.servlet.ServletException;
import org.apache.catalina.connector.Request;
import org.apache.catalina.connector.Response;
import org.apache.catalina.valves.ValveBase;
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.util.Map;

/**
 * Adds browser security headers in Tomcat's engine pipeline rather than a servlet filter, so
 * responses that Tomcat writes itself, such as rejected request paths, carry them too.
 */
@Component
class BrowserHeaders implements WebServerFactoryCustomizer<TomcatServletWebServerFactory> {
    /** React applies style props through the CSSOM, which style-src does not restrict. */
    private static final Map<String,String> HEADERS = Map.of(
            "Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'; "
                    + "frame-ancestors 'none'; form-action 'self'",
            "Cross-Origin-Opener-Policy", "same-origin",
            "Cross-Origin-Resource-Policy", "same-origin",
            "Permissions-Policy", "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
            "Referrer-Policy", "no-referrer",
            "X-Content-Type-Options", "nosniff");

    @Override
    public void customize(TomcatServletWebServerFactory factory) {
        factory.addEngineValves(new Valve());
    }

    private static final class Valve extends ValveBase {
        Valve() {
            super(true);
        }

        @Override
        public void invoke(Request request, Response response) throws IOException, ServletException {
            HEADERS.forEach(response::setHeader);
            boolean api = api(request);
            if (api) response.setHeader("Cache-Control", "no-store");
            // Search engines see this only where robots.txt lets them fetch the path.
            if (api || "/demo".equals(request.getDecodedRequestURI())) response.setHeader("X-Robots-Tag", "noindex");
            getNext().invoke(request, response);
        }
    }

    /**
     * Spring maps the decoded path, with percent-encoding and path parameters removed. The raw path
     * covers requests that Tomcat rejects before decoding completes.
     */
    static boolean api(Request request) {
        return api(request.getDecodedRequestURI()) || api(request.getRequestURI());
    }

    static boolean api(String path) {
        return path != null && path.startsWith("/api/");
    }
}
