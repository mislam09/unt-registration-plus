package dev.untplanner;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.core.io.DefaultResourceLoader;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.TreeSet;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Serves the website's files laid out as the image build lays them out, with a stand-in planner. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "server.address=127.0.0.1")
class SiteTest {
    private static final String BROWSER = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
    private static final Path REPOSITORY = Path.of("..");
    @TempDir static Path root;
    @LocalServerPort int port;

    @DynamicPropertySource
    static void files(DynamicPropertyRegistry properties) throws IOException {
        copy("site/pages", "site");
        copy("site/public", "static");
        copy("frontend/public", "static");
        copy("shared/colors.css", "static/colors.css");
        copy("docs/images/planner-week.png", "static/images/planner-week.png");
        copy("docs/images/extension-panel.png", "static/images/extension-panel.png");
        write("site/planner.html", "<!doctype html><title>Planner</title>");
        write("static/assets/index-DkX2abcd.js", "// stand-in");
        write("static/fonts/inter.woff2", "stand-in");
        properties.add("planner.site.root", () -> root.toUri().toString());
    }

    private static void copy(String from, String to) throws IOException {
        var source = REPOSITORY.resolve(from);
        try (var paths = Files.walk(source)) {
            for (var path : paths.filter(Files::isRegularFile).toList()) {
                write(to + (path.equals(source) ? "" : "/" + source.relativize(path)), Files.readAllBytes(path));
            }
        }
    }

    private static void write(String to, String text) throws IOException {
        write(to, text.getBytes());
    }

    private static void write(String to, byte[] bytes) throws IOException {
        var file = root.resolve(to);
        Files.createDirectories(file.getParent());
        Files.write(file, bytes);
    }

    @TestConfiguration
    static class Failures {
        @RestController
        static class Failing {
            @GetMapping({"/private-page", "/api/v1/private-call"})
            String fail() {
                throw new IllegalStateException("private-detail");
            }
        }
    }

    private HttpResponse<String> send(String method, String path, String... headers) throws Exception {
        var request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path))
                .method(method, HttpRequest.BodyPublishers.noBody()).timeout(Duration.ofSeconds(5));
        if (headers.length > 0) request.headers(headers);
        try (var client = HttpClient.newHttpClient()) {
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }

    /** Sends a request that Java's client would refuse to send, and returns the whole response. */
    private String sendUnchecked(String requestLine, String... headers) throws IOException {
        var request = requestLine + " HTTP/1.1\r\nConnection: close\r\nAccept: " + BROWSER + "\r\n"
                + String.join("\r\n", headers) + (headers.length > 0 ? "\r\n" : "") + "\r\n";
        try (var socket = new Socket("127.0.0.1", port)) {
            socket.setSoTimeout(5000);
            socket.getOutputStream().write(request.getBytes(StandardCharsets.UTF_8));
            return new String(socket.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private static String header(HttpResponse<?> response, String name) {
        return String.join(" | ", response.headers().allValues(name));
    }

    private static void isErrorPage(HttpResponse<String> response, int status, String heading) {
        assertThat(response.statusCode()).isEqualTo(status);
        assertThat(header(response, "Content-Type")).isEqualToIgnoringCase("text/html;charset=UTF-8");
        assertThat(header(response, "Cache-Control")).isEqualTo("no-cache");
        assertThat(header(response, "Content-Security-Policy")).startsWith("default-src 'self'");
        assertThat(response.body()).contains("<h1>" + heading + "</h1>", "href=\"/\"", "href=\"/support\"")
                .doesNotContain("private-", "Exception", "{{");
    }

    @ParameterizedTest
    @CsvSource({"/, UNT Registration Plus", "/planner, Planner", "/privacy, Privacy policy", "/legal, Legal",
            "/support, Support"})
    void pagesAreHtmlThatBrowsersCheckBeforeReuse(String path, String title) throws Exception {
        var page = send("GET", path, "Accept", BROWSER);
        assertThat(page.statusCode()).isEqualTo(200);
        assertThat(page.body()).startsWith("<!doctype html>").contains("<title>" + title).doesNotContain("{{");
        assertThat(header(page, "Content-Type")).isEqualToIgnoringCase("text/html;charset=UTF-8");
        assertThat(header(page, "Cache-Control")).isEqualTo("no-cache");
        assertThat(header(page, "Content-Security-Policy")).startsWith("default-src 'self'");
        var again = send("GET", path, "If-None-Match", header(page, "ETag"));
        assertThat(again.statusCode()).isEqualTo(304);
        assertThat(again.body()).isEmpty();
        assertThat(header(again, "Cache-Control")).isEqualTo("no-cache");
        assertThat(send("HEAD", path).statusCode()).isEqualTo(200);
    }

    @ParameterizedTest
    @CsvSource({"/planner/, /planner", "/privacy/, /privacy", "/legal/, /legal", "/support/, /support",
            "/support/?from=a%20b&x, /support?from=a%20b&x", "/demo, /planner", "/demo/, /planner",
            "/demo?utm=a%0D%0Ab, /planner?utm=a%0D%0Ab", "/demo/?utm=a&b=//c.example, /planner?utm=a&b=//c.example"})
    void aTrailingSlashAndThePlannersEarlierAddressLeadToThePage(String path, String target) throws Exception {
        var result = send("GET", path);
        assertThat(result.statusCode()).isEqualTo(308);
        assertThat(header(result, "Location")).isEqualTo(target);
        assertThat(result.body()).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"/, ''", "/planner, ''", "/privacy, ''", "/robots.txt, ''", "/api/v1/health, noindex",
            "/api/v1/missing, noindex"})
    void searchEnginesAreToldToLeaveOutTheApi(String path, String expected) throws Exception {
        assertThat(header(send("GET", path), "X-Robots-Tag")).isEqualTo(expected);
    }

    @Test
    void robotsMayReadThePathsWhoseHeaderKeepsThemOutOfSearch() throws Exception {
        var robots = send("GET", "/robots.txt");
        assertThat(robots.statusCode()).isEqualTo(200);
        assertThat(header(robots, "Content-Type")).startsWith("text/plain");
        assertThat(robots.body()).contains("User-agent: *").doesNotContainPattern("Disallow: */");
    }

    @Test
    void hashedAssetsAreKeptForAYearAndMissingOnesAreNot() throws Exception {
        var asset = send("GET", "/assets/index-DkX2abcd.js");
        assertThat(asset.statusCode()).isEqualTo(200);
        assertThat(header(asset, "Cache-Control").split(", ?"))
                .containsExactlyInAnyOrder("max-age=31536000", "public", "immutable");
        isErrorPage(send("GET", "/assets/index-Gone1234.js"), 404, "Page not found");
    }

    @ParameterizedTest
    @CsvSource({"/site.css, text/css", "/colors.css, text/css", "/mark.svg, image/svg+xml",
            "/favicon.ico, image/", "/apple-touch-icon.png, image/png", "/THIRD-PARTY-NOTICES.txt, text/plain"})
    void filesWithAFixedNameAreCheckedBeforeReuse(String path, String type) throws Exception {
        isServed(path, type, "no-cache");
    }

    @ParameterizedTest
    @CsvSource({"/fonts/inter.woff2, font/woff2", "/images/planner-week.png, image/png"})
    void fontsAndPicturesAreKeptForADayAndMissingOnesAreNot(String path, String type) throws Exception {
        isServed(path, type, "max-age=86400, public");
        isErrorPage(send("GET", path + ".gone"), 404, "Page not found");
    }

    private void isServed(String path, String type, String cacheControl) throws Exception {
        var file = send("GET", path);
        assertThat(file.statusCode()).isEqualTo(200);
        assertThat(header(file, "Content-Type")).startsWith(type);
        assertThat(header(file, "Cache-Control")).isEqualTo(cacheControl);
        assertThat(header(file, "Last-Modified")).isEmpty();
        assertThat(send("GET", path, "If-None-Match", header(file, "ETag")).statusCode()).isEqualTo(304);
    }

    @ParameterizedTest
    @ValueSource(strings = {"/missing", "/private-missing/page?private-query=1", "/index.html", "/privacy.html",
            "/api", "/META-INF/MANIFEST.MF", "/site/index.html", "/WEB-INF/private-file", "/http:/private-host",
            "/assets/..;/private-file", "/error", "/%65rror;private-name=1?private-query=1"})
    @ExtendWith(OutputCaptureExtension.class)
    void unknownPathsGetAPageAndAreNotLogged(String path, CapturedOutput output) throws Exception {
        isErrorPage(send("GET", path, "Accept", BROWSER), 404, "Page not found");
        assertThat(output).doesNotContain("private-", "INF/");
    }

    /** The server opens this address itself after a failure, which it would report to a client as a 500. */
    @ParameterizedTest
    @CsvSource({"GET, */*", "GET, application/json", "GET, text/html", "HEAD, */*", "POST, application/json"})
    void theAddressOfTheErrorPageIsUnknownToEveryClient(String method, String accept) throws Exception {
        var result = send(method, "/error", "Accept", accept);
        if (method.equals("HEAD")) assertThat(result.statusCode()).isEqualTo(404);
        else isErrorPage(result, 404, "Page not found");
    }

    @Test
    void aMethodThatAPageDoesNotSupportGetsAPageAndTheAllowHeader() throws Exception {
        var result = send("POST", "/privacy", "Accept", BROWSER);
        isErrorPage(result, 405, "This page could not be opened");
        assertThat(header(result, "Allow")).isEqualTo("GET");
        isErrorPage(send("TRACE", "/private-page", "Accept", BROWSER), 405, "This page could not be opened");
    }

    @ParameterizedTest
    @ValueSource(strings = {"GET /private-|", "GET /private-%zz", "GET /private-%00", "GET /%5C%5Cprivate-host/",
            "GET /private%2Fpath", "GET /support?private-\"", "PRIVATE(METHOD /support"})
    @ExtendWith(OutputCaptureExtension.class)
    void aRequestThatTomcatRefusesGetsAPageAndIsNotLogged(String requestLine, CapturedOutput output) throws Exception {
        assertThat(sendUnchecked(requestLine, "Host: 127.0.0.1")).startsWith("HTTP/1.1 400")
                .containsIgnoringCase("\r\nContent-Type: text/html;charset=UTF-8\r\n")
                .contains("\r\nCache-Control: no-cache\r\n", "\r\nContent-Security-Policy: default-src 'self'",
                        "<h1>This page could not be opened</h1>", "href=\"/support\"")
                .doesNotContainIgnoringCase("private");
        assertThat(output).doesNotContainIgnoringCase("private");
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void aMalformedHeaderIsNotLogged(CapturedOutput output) throws Exception {
        assertThat(sendUnchecked("GET /support", "Host: private host")).startsWith("HTTP/1.1 400")
                .contains("<h1>This page could not be opened</h1>");
        assertThat(sendUnchecked("GET /support", "Host: 127.0.0.1", "Private(name: 1")).startsWith("HTTP/1.1 400");
        assertThat(sendUnchecked("GET /support", "Host: 127.0.0.1", "Cookie: private-cookie=a\"b c"))
                .startsWith("HTTP/1.1 200");
        assertThat(output).doesNotContainIgnoringCase("private");
    }

    /** Browsers send these characters in a query unescaped, for example from a link with tracking parameters. */
    @Test
    void aQueryMayHoldWhatBrowsersLeaveUnescaped() throws Exception {
        assertThat(sendUnchecked("GET /support?utm=a|b{c}[d]^e`f\\g", "Host: 127.0.0.1")).startsWith("HTTP/1.1 200")
                .contains("<h1>Support</h1>");
        assertThat(sendUnchecked("GET /demo?utm=a|b{c}[d]^e`f\\g", "Host: 127.0.0.1")).startsWith("HTTP/1.1 308")
                .contains("\r\nLocation: /planner?utm=a|b{c}[d]^e`f\\g\r\n");
    }

    @Test
    void anApiRequestThatTomcatRefusesGetsAProblem() throws Exception {
        for (var path : List.of("/api/v1/courses/CSCE%2F1030", "/api/v1/%zz")) {
            assertThat(sendUnchecked("GET " + path, "Host: 127.0.0.1")).as(path).startsWith("HTTP/1.1 400")
                    .contains("\r\nContent-Type: application/problem+json", "\r\nCache-Control: no-store\r\n")
                    .endsWith("""
                            {"title":"Bad Request","status":400,"detail":"The address or a header of the \
                            request is malformed."}""");
        }
    }

    @Test
    void anUnexpectedFailureGetsAPage() throws Exception {
        isErrorPage(send("GET", "/private-page", "Accept", BROWSER), 500, "Something went wrong");
    }

    @ParameterizedTest
    @CsvSource({"GET, /api/v1/missing, 404", "DELETE, /api/v1/terms, 405", "TRACE, /api/v1/terms, 405",
            "GET, /api/v1/private-call, 500", "GET, /%61pi/v1/missing, 404"})
    void theApiAnswersBrowsersInJson(String method, String path, int status) throws Exception {
        var result = send(method, path, "Accept", BROWSER);
        assertThat(result.statusCode()).isEqualTo(status);
        assertThat(header(result, "Content-Type")).matches("application/(problem\\+)?json.*");
        assertThat(result.body()).startsWith("{").contains("\"status\":" + status).doesNotContain("private-detail");
        assertThat(header(result, "Cache-Control")).isEqualTo("no-store");
    }

    @Test
    void everyLocalLinkOpens() throws Exception {
        var targets = new TreeSet<String>();
        for (var page : List.of("/", "/privacy", "/legal", "/support", "/missing")) {
            var links = Pattern.compile("(?:href|src)=\"(/[^\"]*)\"").matcher(send("GET", page).body());
            while (links.find()) targets.add(links.group(1));
        }
        assertThat(targets).contains("/", "/planner", "/privacy", "/legal", "/support", "/legal#grade-data");
        for (var target : targets) {
            var parts = target.split("#");
            var result = send("GET", parts[0]);
            assertThat(result.statusCode()).as(target).isEqualTo(200);
            if (parts.length > 1) assertThat(result.body()).as(target).contains("id=\"" + parts[1] + "\"");
        }
    }

    @Test
    void theConfiguredAddressAppearsInPageMetadataOnly() throws Exception {
        var resources = new DefaultResourceLoader();
        var named = new SitePages(resources, root.toUri().toString(), "https://planner.example");
        var home = new String(named.read("index").orElseThrow());
        assertThat(home).contains("<link rel=\"canonical\" href=\"https://planner.example/\" />",
                "content=\"https://planner.example/images/planner-week.png\"");
        assertThat(new String(named.read("legal").orElseThrow()))
                .contains("<link rel=\"canonical\" href=\"https://planner.example/legal\" />");
        // Without an address, the lines that need one are left out.
        assertThat(send("GET", "/").body()).doesNotContain("canonical", "og:image", "og:url")
                .contains("og:title");
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void aServerWithPagesSaysAtStartupWhenItHasNoAddress(CapturedOutput output) {
        new SitePages(new DefaultResourceLoader(), root.toUri().toString(), "https://planner.example");
        new SitePages(new DefaultResourceLoader(), "classpath:/", "");
        assertThat(output).doesNotContain("PLANNER_SITE_URL");
        new SitePages(new DefaultResourceLoader(), root.toUri().toString(), "");
        assertThat(output).containsOnlyOnce("PLANNER_SITE_URL is not set");
    }

    @ParameterizedTest
    @ValueSource(strings = {"planner.example", "http://planner.example", "https://planner.example/",
            "https://planner.example/app", "https://user@planner.example", "https://planner.example?x=1", "https://"})
    void refusesAnAddressThatIsNotAnHttpsOrigin(String address) {
        assertThatThrownBy(() -> new SitePages(new DefaultResourceLoader(), "classpath:/", address))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("PLANNER_SITE_URL");
    }

    /** The jar holds the pages only in the image, where the build copies them in. */
    @Test
    void aJarBuiltWithoutThePagesHasNone() {
        assertThat(new SitePages(new DefaultResourceLoader(), "classpath:/", "").read("index")).isEmpty();
    }
}
