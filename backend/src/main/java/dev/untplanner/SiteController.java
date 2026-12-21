package dev.untplanner;

import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.util.DigestUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;

/** Opens the website's pages. The demo page is the planner that the web build produces. */
@Controller
class SiteController {
    private static final String PAGE = "/{page:demo|privacy|legal|support}";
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
    ResponseEntity<Void> withoutSlash(@PathVariable String page) {
        return ResponseEntity.status(HttpStatus.PERMANENT_REDIRECT).location(URI.create("/" + page)).build();
    }
}
