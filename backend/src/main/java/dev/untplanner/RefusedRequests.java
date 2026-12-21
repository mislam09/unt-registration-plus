package dev.untplanner;

import org.apache.catalina.connector.Request;
import org.apache.catalina.connector.Response;
import org.apache.catalina.valves.ErrorReportValve;
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

/**
 * Answers the requests that Tomcat refuses before Spring sees them, such as one with a malformed
 * address. Browsers get the website's error page and API clients a problem body, in place of
 * Tomcat's own page.
 */
@Component
class RefusedRequests implements WebServerFactoryCustomizer<TomcatServletWebServerFactory> {
    private final SitePages pages;

    RefusedRequests(SitePages pages) {
        this.pages = pages;
    }

    @Override
    public void customize(TomcatServletWebServerFactory factory) {
        // Browsers send these characters in a query as they are, so a link that holds one must open.
        factory.addConnectorCustomizers(connector -> connector.setProperty("relaxedQueryChars", "[]{}|^`\\"));
        // Spring Boot's own valve encloses this one and answers only if this one has not.
        factory.addContextCustomizers(context -> context.getParent().getPipeline().addValve(new Report()));
    }

    private final class Report extends ErrorReportValve {
        @Override
        protected void report(Request request, Response response, Throwable failure) {
            if (response.getStatus() < 400 || response.getContentWritten() > 0) return;
            var status = HttpStatus.valueOf(response.getStatus());
            boolean api = BrowserHeaders.api(request);
            String body = api ? problem(status)
                    : pages.error(status).map(html -> new String(html, StandardCharsets.UTF_8)).orElse(null);
            if (body == null || !response.setErrorReported()) return;
            response.setContentType((api ? MediaType.APPLICATION_PROBLEM_JSON : SitePages.HTML).toString());
            if (!api) response.setHeader("Cache-Control", "no-cache");
            try {
                var writer = response.getReporter();
                if (writer == null) return;
                writer.write(body);
                response.finishResponse();
            } catch (IOException ignored) {
                // The client has gone.
            }
        }

        private static String problem(HttpStatus status) {
            return "{\"title\":\"%s\",\"status\":%d,\"detail\":\"%s\"}".formatted(status.getReasonPhrase(), status.value(),
                    status.is4xxClientError() ? "The address or a header of the request is malformed."
                            : "The server could not finish this request.");
        }
    }
}
