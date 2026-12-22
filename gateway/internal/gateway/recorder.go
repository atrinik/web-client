package gateway

import (
	"errors"
	"log/slog"
	"net"
	"net/netip"
	"os"
	"time"
)

// Recording is for making decoder tests from a throwaway account on a local
// server. It keeps only what the server sends, never what the browser sends, so
// a file holds no password. It still holds the account name and everything the
// player saw, so it works only while both ends are on this machine.

var errRecordAddress = errors.New("recording needs a loopback listen address and server")

func loopback(address string) bool {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return false
	}
	ip, err := netip.ParseAddr(host)
	return err == nil && ip.Unmap().IsLoopback()
}

func checkRecording(cfg Config) error {
	if !loopback(cfg.Upstream) {
		return errRecordAddress
	}
	info, err := os.Stat(cfg.RecordDir)
	if err != nil || !info.IsDir() {
		return errors.New("the recording directory does not exist")
	}
	return nil
}

// recording is one game stream's bytes from the server, exactly as sent. A nil
// recording does nothing.
type recording struct {
	file *os.File
	log  *slog.Logger
}

func (g *Gateway) startRecording() *recording {
	if g.cfg.RecordDir == "" {
		return nil
	}
	// CreateTemp makes the file readable by its owner only.
	f, err := os.CreateTemp(g.cfg.RecordDir, time.Now().Format("20060102-150405")+"-*.game")
	if err != nil {
		g.cfg.Logger.Error("recording failed")
		return nil
	}
	return &recording{file: f, log: g.cfg.Logger}
}

func (r *recording) write(b []byte) {
	if r == nil || r.file == nil {
		return
	}
	if _, err := r.file.Write(b); err != nil {
		r.log.Error("recording stopped")
		r.close()
	}
}

func (r *recording) close() {
	if r != nil && r.file != nil {
		_ = r.file.Close()
		r.file = nil
	}
}
