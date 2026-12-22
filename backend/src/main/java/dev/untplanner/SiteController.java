package dev.untplanner;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.util.DigestUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.server.ResponseStatusException;

/** Opens the website's pages. The planner is the page that the web build produces. */
@Controller
class SiteController {
    private static final String PAGE = "/{page:planner|privacy|legal|support}";
    private final SitePages pages;

    SiteController(SitePages pages) {
        this.pages = pages;
    }

    @GetMapping("/")
    ResponseEntity<byte[]> home() {
        return open("index");
    }

    @GetMapping(PAGE)
    ResponseEntity<byte[]> open(@PathVariable String page) {
        byte[] html = pages.read(page).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        return ResponseEntity.ok().contentType(SitePages.HTML).cacheControl(CacheControl.noCache())
                .eTag(DigestUtils.md5DigestAsHex(html)).body(html);
    }

    /** The planner loads its files relative to its own address, so it opens only without the slash. */
    @GetMapping(PAGE + "/")
    ResponseEntity<Void> withoutSlash(@PathVariable String page, HttpServletRequest request) {
        return moved("/" + page, request);
    }

    /** The planner's earlier address. */
    @GetMapping({"/demo", "/demo/"})
    ResponseEntity<Void> earlierPlanner(HttpServletRequest request) {
        return moved("/planner", request);
    }

    /** Sets the header as text, since a query may hold characters that a URI does not accept. */
    private static ResponseEntity<Void> moved(String path, HttpServletRequest request) {
        String query = request.getQueryString();
        return ResponseEntity.status(HttpStatus.PERMANENT_REDIRECT).cacheControl(CacheControl.noCache())
                .header(HttpHeaders.LOCATION, query == null ? path : path + "?" + query).build();
    }
}
