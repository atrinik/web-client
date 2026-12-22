package gateway

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func pageConfig(directory string) Config {
	return Config{
		Upstream: "127.0.0.1:1", ServerID: strings.Repeat("ab", 32), Origins: []string{"https://play.example.org"}, PageDir: directory,
		MaxSessions: 1, MaxPending: 1, MaxPerIP: 1, MaxPendingPerIP: 1, ConnectsPerMinute: 1,
		ConnectTimeout: time.Second, LoginTimeout: time.Second, WriteTimeout: time.Second,
	}
}

func TestPageIsServedAndNothingElse(t *testing.T) {
	outside := t.TempDir()
	directory := filepath.Join(outside, "page")
	for name, text := range map[string]string{
		"secret": "secret", "page/index.html": "<!doctype html>page", "page/assets/app-1234.js": "app()",
		"page/art/manifest.json": "{}", "page/.hidden": "hidden", "page/.git/config": "hidden",
	} {
		file := filepath.Join(outside, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink("../secret", filepath.Join(directory, "link")); err != nil {
		t.Fatal(err)
	}
	g, err := New(pageConfig(directory))
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		target string
		status int
		body   string
		cache  string
	}{
		{"/", http.StatusOK, "<!doctype html>page", "no-cache"},
		{"/assets/app-1234.js", http.StatusOK, "app()", "public, max-age=31536000, immutable"},
		{"/art/manifest.json", http.StatusOK, "{}", "no-cache"},
		{"/healthz", http.StatusOK, "ok\n", ""},
		{"/index.html", http.StatusOK, "<!doctype html>page", "no-cache"},
		{"/v1/other", http.StatusNotFound, "", ""},
		{"/assets/", http.StatusNotFound, "", ""},
		{"/art", http.StatusNotFound, "", ""},
		{"/missing", http.StatusNotFound, "", ""},
		{"/link", http.StatusNotFound, "", ""},
		{"/.hidden", http.StatusNotFound, "", ""},
		{"/.git/config", http.StatusNotFound, "", ""},
		{"/%2e%2e/secret", http.StatusNotFound, "", ""},
	} {
		w := httptest.NewRecorder()
		g.ServeHTTP(w, httptest.NewRequest(http.MethodGet, c.target, nil))
		if w.Code != c.status || (c.status == http.StatusOK && w.Body.String() != c.body) {
			t.Errorf("%s: got %d %q", c.target, w.Code, w.Body)
		}
		if w.Header().Get("Cache-Control") != c.cache {
			t.Errorf("%s: cache %q", c.target, w.Header().Get("Cache-Control"))
		}
		if strings.Contains(w.Body.String(), "secret") || strings.Contains(w.Body.String(), "hidden") {
			t.Errorf("%s: gave a file away", c.target)
		}
	}
	page := httptest.NewRecorder()
	g.ServeHTTP(page, httptest.NewRequest(http.MethodGet, "/", nil))
	for name, want := range map[string]string{
		"Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
		"Content-Security-Policy": pagePolicy, "Last-Modified": "",
	} {
		if got := page.Header().Get(name); got != want {
			t.Errorf("%s: got %q", name, got)
		}
	}
	w := httptest.NewRecorder()
	g.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/", nil))
	if w.Code != http.StatusMethodNotAllowed {
		t.Errorf("POST: got %d", w.Code)
	}
}

func TestNewPageReplacesTheOldWhateverItsDate(t *testing.T) {
	directory := t.TempDir()
	index := filepath.Join(directory, "index.html")
	get := func(g *Gateway, etag string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		if etag != "" {
			r.Header.Set("If-None-Match", etag)
			r.Header.Set("If-Modified-Since", time.Now().UTC().Format(http.TimeFormat))
		}
		w := httptest.NewRecorder()
		g.ServeHTTP(w, r)
		return w
	}
	open := func(text string) *Gateway {
		if err := os.WriteFile(index, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(index, time.Unix(0, 0), time.Unix(0, 0)); err != nil {
			t.Fatal(err)
		}
		g, err := New(pageConfig(directory))
		if err != nil {
			t.Fatal(err)
		}
		return g
	}
	old := open("old")
	etag := get(old, "").Header().Get("ETag")
	if w := get(old, etag); w.Code != http.StatusNotModified {
		t.Errorf("same page: got %d", w.Code)
	}
	replaced := open("new")
	if w := get(old, ""); w.Body.String() != "old" {
		t.Errorf("a running gateway changed its page to %q", w.Body)
	}
	if w := get(replaced, etag); w.Code != http.StatusOK || w.Body.String() != "new" {
		t.Errorf("new page: got %d %q", w.Code, w.Body)
	}
}

func TestPageMustExist(t *testing.T) {
	if _, err := New(pageConfig(t.TempDir())); err == nil {
		t.Error("a directory without index.html was accepted")
	}
}
