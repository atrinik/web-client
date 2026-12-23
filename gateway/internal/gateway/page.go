package gateway

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"strings"
	"time"
)

const (
	// The page runs its own scripts and WebAssembly, and talks to this gateway
	// and the server directory only.
	pagePolicy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
		"img-src 'self' data: blob:; connect-src 'self' https://classic.meta.atrinik.org; media-src blob:; " +
		"object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
	maxPageBytes = 256 << 20
	// A browser that stops reading must not hold a connection forever.
	pageWriteTimeout = 5 * time.Minute
)

type pageFile struct {
	data []byte
	etag string
}

// page serves a built page, so that page and gateway share one origin. It reads
// the directory once: a page stays whole while its files are being replaced.
func page(directory string) (http.HandlerFunc, error) {
	root, err := os.OpenRoot(directory) // links cannot lead out of it
	if err != nil {
		return nil, err
	}
	defer root.Close()
	files, total := map[string]pageFile{}, int64(0)
	err = fs.WalkDir(root.FS(), ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if name != "." && strings.HasPrefix(entry.Name(), ".") {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if !entry.Type().IsRegular() {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if total += info.Size(); total > maxPageBytes {
			return errors.New("the page is too large")
		}
		data, err := fs.ReadFile(root.FS(), name)
		if err != nil {
			return err
		}
		files["/"+name] = pageFile{data, fmt.Sprintf(`"%x"`, sha256.Sum256(data))}
		return nil
	})
	if err != nil {
		return nil, err
	}
	index, ok := files["/index.html"]
	if !ok {
		return nil, errors.New("no index.html")
	}
	files["/"] = index
	return func(w http.ResponseWriter, r *http.Request) {
		file, ok := files[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(pageWriteTimeout))
		h := w.Header()
		h.Set("Content-Security-Policy", pagePolicy)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("ETag", file.etag)
		// The build puts a hash of the content into these names.
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			h.Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			h.Set("Cache-Control", "no-cache")
		}
		name := r.URL.Path
		if name == "/" {
			name = "/index.html"
		}
		// No date: archives and rollbacks give files old ones, and the ETag says it better.
		http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(file.data))
	}, nil
}
