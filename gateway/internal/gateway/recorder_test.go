package gateway

import (
	"bytes"
	"io"
	"net"
	"os"
	"path/filepath"
	"testing"

	"github.com/coder/websocket"
	"github.com/quic-go/quic-go"
)

func TestRecordingKeepsOnlyWhatTheServerSends(t *testing.T) {
	addr, id := fakeServer(t, func(_ byte, _ *quic.Conn, q *quic.Stream) {
		_, _ = io.ReadFull(q, make([]byte, 6))
		_, _ = q.Write([]byte("answer"))
		_ = q.Close()
	})
	dir := t.TempDir()
	_, url := start(t, addr, id, func(c *Config) { c.RecordDir = dir })
	c := mustDial(t, url)
	write(t, c, opOpen, 1, []byte{kindGame})
	write(t, c, opData, 1, []byte("secret"))
	if b := read(t, c); !bytes.Equal(b[3:], []byte("answer")) {
		t.Fatalf("got %q", b)
	}
	if b := read(t, c); b[0] != opFin {
		t.Fatalf("got %x", b)
	}
	wantClose(t, c, websocket.StatusGoingAway)
	files, _ := filepath.Glob(filepath.Join(dir, "*.game"))
	if len(files) != 1 {
		t.Fatalf("files %v", files)
	}
	got, err := os.ReadFile(files[0])
	if err != nil || string(got) != "answer" {
		t.Fatalf("recorded %q, %v", got, err)
	}
	if info, _ := os.Stat(files[0]); info.Mode().Perm() != 0o600 {
		t.Fatalf("mode %v", info.Mode())
	}
}

func TestRecordingStaysOnThisMachine(t *testing.T) {
	cfg := Config{Upstream: "game.example.org:1730", RecordDir: t.TempDir()}
	for _, upstream := range []string{"game.example.org:1730", "192.0.2.1:1730", "localhost:1730"} {
		cfg.Upstream = upstream
		if checkRecording(cfg) == nil {
			t.Errorf("%s accepted", upstream)
		}
	}
	cfg.Upstream = "[::1]:1730"
	if err := checkRecording(cfg); err != nil {
		t.Error(err)
	}
	cfg.RecordDir = filepath.Join(cfg.RecordDir, "missing")
	if checkRecording(cfg) == nil {
		t.Error("missing directory accepted")
	}

	addr, id := fakeServer(t, echo)
	g, _ := start(t, addr, id, func(c *Config) { c.RecordDir = t.TempDir() })
	l, err := net.Listen("tcp", "0.0.0.0:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	if err := g.Serve(t.Context(), l); err != errRecordAddress {
		t.Errorf("listening everywhere: %v", err)
	}
}
