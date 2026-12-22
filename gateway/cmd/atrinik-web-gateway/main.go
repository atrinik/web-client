// Command atrinik-web-gateway lets browsers play on one Classic server.
package main

import (
	"context"
	"flag"
	"log/slog"
	"net"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/atrinik/web-client/gateway/internal/gateway"
)

func main() {
	log := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	if err := run(log); err != nil {
		log.Error("gateway stopped", "error", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	cfg := gateway.Config{Logger: log}
	listen := flag.String("listen", "127.0.0.1:8730", "HTTP listen address; put TLS in front of it")
	origins := flag.String("origins", "", "comma-separated page origins allowed to connect, such as https://play.atrinik.com")
	flag.StringVar(&cfg.Upstream, "server", "127.0.0.1:1730", "Classic server host:port")
	flag.StringVar(&cfg.ServerID, "server-id", "", "SHA-256 of the server's certificate")
	flag.StringVar(&cfg.ClientIPHeader, "client-ip-header", "",
		"header holding the client address, such as CF-Connecting-IP; set it only if every request passes the proxy that writes it")
	flag.StringVar(&cfg.PageDir, "page", "", "directory of the built page to serve at /, so that page and gateway share an origin")
	flag.IntVar(&cfg.MaxSessions, "max-sessions", 100, "most sessions at once")
	flag.IntVar(&cfg.MaxPending, "max-pending", 32, "most sessions not yet in the game; the server itself allows 128 in total")
	flag.IntVar(&cfg.MaxPerIP, "max-per-address", 8, "most sessions per client address")
	flag.IntVar(&cfg.MaxPendingPerIP, "max-pending-per-address", 3, "most sessions not yet in the game per client address")
	flag.IntVar(&cfg.ConnectsPerMinute, "connects-per-minute", 20, "new sessions per client address and minute")
	flag.DurationVar(&cfg.ConnectTimeout, "connect-timeout", 10*time.Second, "time to reach the server")
	flag.DurationVar(&cfg.LoginTimeout, "login-timeout", 5*time.Minute, "time allowed before entering the game")
	flag.DurationVar(&cfg.WriteTimeout, "write-timeout", 10*time.Second, "time a stalled peer may block")
	flag.StringVar(&cfg.RecordDir, "record", "",
		"development only: existing directory to keep what a server on this machine sends, for decoder tests")
	flag.Parse()
	for o := range strings.SplitSeq(*origins, ",") {
		if o = strings.TrimSpace(o); o != "" {
			cfg.Origins = append(cfg.Origins, o)
		}
	}
	g, err := gateway.New(cfg)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	l, err := net.Listen("tcp", *listen)
	if err != nil {
		return err
	}
	log.Info("listening", "address", *listen, "server", cfg.Upstream)
	return g.Serve(ctx, l)
}
