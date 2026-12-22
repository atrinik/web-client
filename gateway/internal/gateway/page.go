package gateway

import (
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
)

// The page runs its own scripts and WebAssembly, and talks to this gateway and
// the server directory only.
const pagePolicy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
	"img-src 'self' blob: data:; connect-src 'self' https://classic.meta.atrinik.org; " +
	"object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

// page serves a built page, so that page and gateway share one origin.
func page(directory string) (http.Handler, error) {
	root, err := os.OpenRoot(directory) // links cannot lead out of it
	if err != nil {
		return nil, err
	}
	if _, err := fs.Stat(root.FS(), "index.html"); err != nil {
		_ = root.Close()
		return nil, err
	}
	files := http.FileServerFS(root.FS())
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if name != "" {
			// No lists of files, and no files that begin with a dot.
			info, err := fs.Stat(root.FS(), name)
			if err != nil || info.IsDir() || strings.HasPrefix(name, ".") || strings.Contains(name, "/.") {
				http.NotFound(w, r)
				return
			}
		}
		h := w.Header()
		h.Set("Content-Security-Policy", pagePolicy)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		// The build puts a hash of the content into these names.
		if strings.HasPrefix(name, "assets/") {
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			h.Set("Cache-Control", "no-cache")
		}
		files.ServeHTTP(w, r)
	}), nil
}
