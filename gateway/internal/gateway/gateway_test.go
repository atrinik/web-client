package gateway

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"encoding/binary"
	"encoding/hex"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/quic-go/quic-go"
)

// fakeServer runs handle for each stream, after checking its preface.
func fakeServer(t *testing.T, handle func(kind byte, c *quic.Conn, q *quic.Stream)) (addr, id string) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tpl := &x509.Certificate{SerialNumber: big.NewInt(1), NotAfter: time.Now().Add(time.Hour)}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	l, err := quic.ListenAddr("127.0.0.1:0", &tls.Config{
		Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}, NextProtos: []string{alpn},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = l.Close() })
	go func() {
		for {
			c, err := l.Accept(context.Background())
			if err != nil {
				return
			}
			go func() {
				for {
					q, err := c.AcceptStream(context.Background())
					if err != nil {
						return
					}
					go func() {
						p := make([]byte, 8)
						if _, err := io.ReadFull(q, p); err != nil {
							return
						}
						if !bytes.Equal(p, preface(p[4])) {
							t.Errorf("preface %x", p)
						}
						handle(p[4], c, q)
					}()
				}
			}()
		}
	}()
	sum := sha256.Sum256(der)
	return l.Addr().String(), hex.EncodeToString(sum[:])
}

func echo(_ byte, _ *quic.Conn, q *quic.Stream) {
	_, _ = io.Copy(q, q)
	_ = q.Close()
}

func start(t *testing.T, addr, id string, edit func(*Config)) (*Gateway, string) {
	t.Helper()
	cfg := Config{Upstream: addr, ServerID: id, Origins: []string{"https://play.test"}, MaxSessions: 10,
		MaxPending: 10, MaxPerIP: 10, MaxPendingPerIP: 10, ConnectsPerMinute: 100, ConnectTimeout: 3 * time.Second,
		LoginTimeout: time.Minute, WriteTimeout: 3 * time.Second}
	if edit != nil {
		edit(&cfg)
	}
	g, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); _ = g.Serve(ctx, l) }()
	t.Cleanup(func() { cancel(); <-done })
	return g, "http://" + l.Addr().String()
}

func ctxT(t *testing.T) context.Context {
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	t.Cleanup(cancel)
	return ctx
}

func dialWS(t *testing.T, url, origin string) (*websocket.Conn, int, error) {
	t.Helper()
	c, resp, err := websocket.Dial(ctxT(t), url+"/v1/connect", &websocket.DialOptions{
		Subprotocols: []string{Subprotocol}, HTTPHeader: http.Header{"Origin": {origin}}})
	code := 0
	if resp != nil {
		code = resp.StatusCode
	}
	if err == nil {
		c.SetReadLimit(1 << 20)
		t.Cleanup(func() { _ = c.CloseNow() })
	}
	return c, code, err
}

func mustDial(t *testing.T, url string) *websocket.Conn {
	t.Helper()
	c, _, err := dialWS(t, url, "https://play.test")
	if err != nil {
		t.Fatal(err)
	}
	if b := read(t, c); !bytes.Equal(b, []byte{opHello, 0, 0, muxVersion}) {
		t.Fatalf("hello %x", b)
	}
	return c
}

func read(t *testing.T, c *websocket.Conn) []byte {
	t.Helper()
	_, b, err := c.Read(ctxT(t))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func write(t *testing.T, c *websocket.Conn, op byte, id uint16, p []byte) {
	t.Helper()
	if err := c.Write(ctxT(t), websocket.MessageBinary, encode(op, id, p)); err != nil {
		t.Fatal(err)
	}
}

func wantClose(t *testing.T, c *websocket.Conn, code websocket.StatusCode) {
	t.Helper()
	for {
		_, _, err := c.Read(ctxT(t))
		if err != nil {
			if got := websocket.CloseStatus(err); got != code {
				t.Fatalf("close status %v (%v), want %v", got, err, code)
			}
			return
		}
	}
}

func TestStreamsAreCarriedAndFinished(t *testing.T) {
	addr, id := fakeServer(t, echo)
	_, url := start(t, addr, id, nil)
	c := mustDial(t, url)
	write(t, c, opOpen, 1, []byte{kindGame})
	write(t, c, opData, 1, []byte("hello"))
	if b := read(t, c); !bytes.Equal(b, encode(opData, 1, []byte("hello"))) {
		t.Fatalf("got %x", b)
	}
	write(t, c, opOpen, 2, []byte{kindAsset})
	write(t, c, opData, 2, []byte("asset"))
	write(t, c, opFin, 2, nil)
	if b := read(t, c); !bytes.Equal(b, encode(opData, 2, []byte("asset"))) {
		t.Fatalf("got %x", b)
	}
	if b := read(t, c); !bytes.Equal(b, encode(opFin, 2, nil)) {
		t.Fatalf("got %x", b)
	}
}

func TestAssetResetKeepsTheSession(t *testing.T) {
	addr, id := fakeServer(t, func(kind byte, c *quic.Conn, q *quic.Stream) {
		if kind == kindGame {
			echo(kind, c, q)
			return
		}
		q.CancelWrite(4)
		q.CancelRead(4)
	})
	_, url := start(t, addr, id, nil)
	c := mustDial(t, url)
	write(t, c, opOpen, 1, []byte{kindGame})
	write(t, c, opOpen, 2, []byte{kindAsset})
	if b := read(t, c); !bytes.Equal(b, encode(opReset, 2, []byte{0, 0, 0, 4})) {
		t.Fatalf("got %x", b)
	}
	write(t, c, opData, 1, []byte("on"))
	if b := read(t, c); !bytes.Equal(b, encode(opData, 1, []byte("on"))) {
		t.Fatalf("got %x", b)
	}
}

func TestGameStreamEndIsTheServerClosing(t *testing.T) {
	addr, id := fakeServer(t, func(_ byte, _ *quic.Conn, q *quic.Stream) {
		_, _ = q.Write([]byte("goodbye"))
		_ = q.Close()
	})
	g, url := start(t, addr, id, nil)
	c := mustDial(t, url)
	write(t, c, opOpen, 1, []byte{kindGame})
	if b := read(t, c); !bytes.Equal(b, encode(opData, 1, []byte("goodbye"))) {
		t.Fatalf("got %x", b)
	}
	wantClose(t, c, websocket.StatusGoingAway)
	waitIdle(t, g)
}

func TestLargeTransferToSlowBrowser(t *testing.T) {
	want := bytes.Repeat([]byte("atrinik"), 1<<19) // 3.5 MiB, over every window
	addr, id := fakeServer(t, func(_ byte, _ *quic.Conn, q *quic.Stream) { _, _ = q.Write(want); _ = q.Close() })
	_, url := start(t, addr, id, nil)
	c := mustDial(t, url)
	write(t, c, opOpen, 1, []byte{kindGame})
	time.Sleep(300 * time.Millisecond)
	var got []byte
	for {
		b := read(t, c)
		if b[0] == opFin {
			break
		}
		got = append(got, b[muxHeader:]...)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("got %d bytes, want %d", len(got), len(want))
	}
}

func TestStalledBrowserIsDropped(t *testing.T) {
	addr, id := fakeServer(t, func(_ byte, _ *quic.Conn, q *quic.Stream) {
		for b := make([]byte, 1<<20); ; {
			if _, err := q.Write(b); err != nil {
				return
			}
		}
	})
	g, url := start(t, addr, id, func(c *Config) { c.WriteTimeout = 200 * time.Millisecond })
	c := mustDial(t, url)
	write(t, c, opOpen, 1, []byte{kindGame})
	waitIdle(t, g)
}

func waitIdle(t *testing.T, g *Gateway) {
	t.Helper()
	for end := time.Now().Add(12 * time.Second); time.Now().Before(end); time.Sleep(20 * time.Millisecond) {
		g.limits.mu.Lock()
		total, pending := g.limits.total, g.limits.pending
		g.limits.mu.Unlock()
		if total == 0 && pending == 0 {
			return
		}
	}
	t.Fatal("session was not released")
}

// What keeps the gateway awake where it runs in a container counts on this.
func TestHealthCountsSessions(t *testing.T) {
	addr, id := fakeServer(t, echo)
	g, url := start(t, addr, id, nil)
	want := func(n string) {
		t.Helper()
		resp, err := http.Get(url + "/healthz")
		if err != nil {
			t.Fatal(err)
		}
		_ = resp.Body.Close()
		if got := resp.Header.Get("Atrinik-Sessions"); got != n {
			t.Fatalf("%q sessions, want %s", got, n)
		}
	}
	want("0")
	a, _ := mustDial(t, url), mustDial(t, url)
	want("2")
	_ = a.CloseNow()
	for end := time.Now().Add(5 * time.Second); g.limits.sessions() != 1 && time.Now().Before(end); {
		time.Sleep(20 * time.Millisecond)
	}
	want("1")
}

func TestWrongCertificateIsRefused(t *testing.T) {
	addr, _ := fakeServer(t, func(byte, *quic.Conn, *quic.Stream) { t.Error("stream reached an unpinned server") })
	g, url := start(t, addr, strings.Repeat("ab", 32), nil)
	c, _, err := dialWS(t, url, "https://play.test")
	if err != nil {
		t.Fatal(err)
	}
	wantClose(t, c, websocket.StatusTryAgainLater)
	waitIdle(t, g)
}

func TestForeignOriginIsRefused(t *testing.T) {
	addr, id := fakeServer(t, echo)
	g, url := start(t, addr, id, nil)
	// The last one is what a DNS-rebound page would send.
	for _, origin := range []string{"https://evil.test", "http://play.test", "", url} {
		if _, code, err := dialWS(t, url, origin); err == nil || code != http.StatusForbidden {
			t.Fatalf("%q: code %d, err %v", origin, code, err)
		}
	}
	waitIdle(t, g)
}

func TestProtocolViolationsCloseTheSession(t *testing.T) {
	addr, id := fakeServer(t, echo)
	g, url := start(t, addr, id, nil)
	game := encode(opOpen, 1, []byte{kindGame})
	for name, msgs := range map[string][][]byte{
		"short":               {{1}},
		"unknown op":          {encode(9, 1, nil)},
		"stream zero":         {encode(opOpen, 0, []byte{kindGame})},
		"unknown kind":        {encode(opOpen, 1, []byte{4})},
		"asset before game":   {encode(opOpen, 1, []byte{kindAsset})},
		"second game":         {game, encode(opOpen, 2, []byte{kindGame})},
		"duplicate ID":        {game, encode(opOpen, 1, []byte{kindAsset})},
		"long asset request":  {game, encode(opOpen, 2, []byte{kindAsset}), encode(opData, 2, make([]byte, maxAssetRequest+1))},
		"four asset streams":  {game, encode(opOpen, 2, []byte{2}), encode(opOpen, 3, []byte{2}), encode(opOpen, 4, []byte{3}), encode(opOpen, 5, []byte{2})},
		"browser sends hello": {encode(opHello, 0, []byte{1})},
	} {
		t.Run(name, func(t *testing.T) {
			c := mustDial(t, url)
			for _, m := range msgs {
				if err := c.Write(ctxT(t), websocket.MessageBinary, m); err != nil {
					t.Fatal(err)
				}
			}
			wantClose(t, c, websocket.StatusPolicyViolation)
		})
	}
	waitIdle(t, g)
}

func TestEitherSideClosing(t *testing.T) {
	addr, id := fakeServer(t, func(_ byte, c *quic.Conn, _ *quic.Stream) { _ = c.CloseWithError(0, "") })
	g, url := start(t, addr, id, nil)
	c := mustDial(t, url)
	write(t, c, opOpen, 1, []byte{kindGame})
	wantClose(t, c, websocket.StatusGoingAway)
	c = mustDial(t, url)
	_ = c.Close(websocket.StatusNormalClosure, "")
	waitIdle(t, g)
}

func TestLoginFreesThePendingSlotAndStopsTheTimeout(t *testing.T) {
	player := []byte{0, 3, cmdPlayer, 1, 2}
	addr, id := fakeServer(t, func(_ byte, _ *quic.Conn, q *quic.Stream) {
		b := make([]byte, 1)
		if _, err := q.Read(b); err == nil {
			_, _ = q.Write(player)
		}
		_, _ = io.Copy(q, q)
	})
	_, url := start(t, addr, id, func(c *Config) { c.MaxPending = 1; c.LoginTimeout = 700 * time.Millisecond })
	c := mustDial(t, url)
	if _, code, _ := dialWS(t, url, "https://play.test"); code != http.StatusTooManyRequests {
		t.Fatalf("second pending session: %d", code)
	}
	write(t, c, opOpen, 1, []byte{kindGame})
	write(t, c, opData, 1, []byte{1})
	read(t, c)
	idle := mustDial(t, url)
	wantClose(t, idle, websocket.StatusPolicyViolation) // never logs in
	write(t, c, opData, 1, []byte("on"))
	if b := read(t, c); !bytes.Equal(b[muxHeader:], []byte("on")) {
		t.Fatalf("got %x", b)
	}
}

func TestLimiter(t *testing.T) {
	now := time.Unix(0, 0)
	l := &limiter{maxTotal: 3, maxPending: 3, maxPerIP: 2, maxPendingPerIP: 2, perMinute: 3, now: func() time.Time { return now }, ips: map[netip.Addr]*ipState{}}
	a, b := netip.MustParseAddr("192.0.2.1"), netip.MustParseAddr("192.0.2.2")
	for i, step := range []struct {
		ip   netip.Addr
		want string
	}{{a, ""}, {a, ""}, {a, "address"}, {b, ""}, {b, "total"}} {
		if got := l.admit(step.ip); got != step.want {
			t.Fatalf("step %d: %q, want %q", i, got, step.want)
		}
	}
	l.release(a, true)
	if got := l.admit(a); got != "" {
		t.Fatal(got)
	}
	l.release(a, true)
	if got := l.admit(a); got != "rate" {
		t.Fatal(got)
	}
	now = now.Add(time.Minute)
	if got := l.admit(a); got != "" {
		t.Fatal(got)
	}
}

func TestLimiterPerAddress(t *testing.T) {
	now := time.Unix(1000, 0)
	l := &limiter{maxTotal: 9, maxPending: 3, maxPerIP: 9, maxPendingPerIP: 2, perMinute: 9, now: func() time.Time { return now }, ips: map[netip.Addr]*ipState{}}
	a, b, c := netip.MustParseAddr("192.0.2.1"), netip.MustParseAddr("192.0.2.2"), netip.MustParseAddr("192.0.2.3")
	for i, step := range []struct {
		ip   netip.Addr
		want string
	}{{a, ""}, {a, ""}, {a, "address pending"}, {b, ""}, {c, "pending"}} {
		if got := l.admit(step.ip); got != step.want {
			t.Fatalf("step %d: %q, want %q", i, got, step.want)
		}
	}
	if len(l.ips) != 2 {
		t.Fatal("a refused address was remembered")
	}
	if n, again := l.refusals(), l.refusals(); n != 2 || again != 0 {
		t.Fatal(n, again)
	}
	l.loggedIn(a)
	if got := l.admit(a); got != "" {
		t.Fatal(got)
	}
	l.release(a, false)
	l.release(a, true)
	l.release(a, true)
	l.release(b, true)
	now = now.Add(2 * time.Minute)
	if got := l.admit(c); got != "" || len(l.ips) != 1 || l.pending != 1 || l.total != 1 {
		t.Fatal(got, l.ips, l.pending, l.total)
	}
}

// More assets than the server's stream limit, each answered before the browser
// finishes asking.
func TestEarlyAnswersDoNotUseUpStreams(t *testing.T) {
	addr, id := fakeServer(t, func(kind byte, c *quic.Conn, q *quic.Stream) {
		if kind == kindGame {
			echo(kind, c, q)
			return
		}
		b := make([]byte, 1)
		_, _ = q.Read(b)
		_, _ = q.Write(b)
		_ = q.Close()
		_, _ = io.Copy(io.Discard, q) // frees the stream once the request has ended
	})
	_, url := start(t, addr, id, nil)
	c := mustDial(t, url)
	write(t, c, opOpen, 1, []byte{kindGame})
	for i := range 250 {
		write(t, c, opOpen, 2, []byte{kindAsset})
		write(t, c, opData, 2, []byte("x"))
		if b := read(t, c); !bytes.Equal(b, encode(opData, 2, []byte("x"))) {
			t.Fatalf("asset %d: %x", i, b)
		}
		if b := read(t, c); !bytes.Equal(b, encode(opFin, 2, nil)) {
			t.Fatalf("asset %d: %x", i, b)
		}
		if i%2 == 0 {
			write(t, c, opFin, 2, nil) // late; the others never finish
		}
	}
}

// Classic says why, then closes the connection at once.
func TestLastMessageArrivesBeforeTheClose(t *testing.T) {
	addr, id := fakeServer(t, func(_ byte, c *quic.Conn, q *quic.Stream) {
		_, _ = q.Write([]byte("kicked"))
		time.Sleep(100 * time.Millisecond) // quic-go drops unsent data on close
		_ = c.CloseWithError(0, "")
	})
	_, url := start(t, addr, id, nil)
	for range 5 {
		c := mustDial(t, url)
		write(t, c, opOpen, 1, []byte{kindGame})
		if b := read(t, c); !bytes.Equal(b, encode(opData, 1, []byte("kicked"))) {
			t.Fatalf("got %x", b)
		}
		wantClose(t, c, websocket.StatusGoingAway)
	}
}

// The server must be able to send game data however much asset data is unread.
func TestUnreadAssetsDoNotBlockTheGame(t *testing.T) {
	addr, id := fakeServer(t, func(kind byte, _ *quic.Conn, q *quic.Stream) {
		if kind == kindGame {
			b := make([]byte, 1)
			_, _ = q.Read(b)
			_, _ = q.Write(b)
			return
		}
		_, _ = q.Write(make([]byte, 4<<20))
	})
	g, _ := start(t, addr, id, nil)
	conn, err := g.dial(ctxT(t))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.CloseWithError(0, "") }()
	open := func(kind byte) *quic.Stream {
		q, err := conn.OpenStreamSync(ctxT(t))
		if err == nil {
			_, err = q.Write(preface(kind))
		}
		if err != nil {
			t.Fatal(err)
		}
		return q
	}
	game := open(kindGame)
	for range maxAssetStreams {
		q := open(kindAsset)
		_ = q.SetReadDeadline(time.Now().Add(2 * time.Second))
		// Reading a little lets the windows grow to their maximum.
		if _, err := io.CopyN(io.Discard, q, 2<<20); err != nil {
			t.Fatal(err)
		}
	}
	time.Sleep(200 * time.Millisecond) // the rest fills up, unread
	_, _ = game.Write([]byte("x"))
	_ = game.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, err := io.ReadFull(game, make([]byte, 1)); err != nil {
		t.Fatal(err)
	}
}

func TestSlowBrowserCannotPileUpStreams(t *testing.T) {
	addr, id := fakeServer(t, func(kind byte, _ *quic.Conn, q *quic.Stream) {
		if kind != kindGame {
			q.CancelWrite(4)
			q.CancelRead(4)
			return
		}
		for b := make([]byte, 32<<10); ; {
			if _, err := q.Write(b); err != nil {
				return
			}
		}
	})
	_, url := start(t, addr, id, nil)
	c := mustDial(t, url)
	write(t, c, opOpen, 1, []byte{kindGame})
	before := runtime.NumGoroutine()
	go func() { // never reads, so the resets cannot be delivered
		for i := range 200 {
			if c.Write(t.Context(), websocket.MessageBinary, encode(opOpen, uint16(i+2), []byte{kindAsset})) != nil {
				return
			}
			time.Sleep(5 * time.Millisecond) // lets each reset arrive, or a fourth open is refused
		}
	}()
	for range 20 {
		time.Sleep(50 * time.Millisecond)
		if n := runtime.NumGoroutine() - before; n > 60 {
			t.Fatalf("%d more goroutines", n)
		}
	}
}

func TestShutdownWhileDialling(t *testing.T) {
	silent, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = silent.Close() }()
	g, url := start(t, silent.LocalAddr().String(), strings.Repeat("ab", 32), nil)
	c, _, err := dialWS(t, url, "https://play.test")
	if err != nil {
		t.Fatal(err)
	}
	g.stop()
	wantClose(t, c, websocket.StatusGoingAway)
}

func TestGameDataGoesFirst(t *testing.T) {
	s := &session{game: make(chan []byte, 5), bulk: make(chan []byte, 5)}
	for range 5 {
		s.bulk <- []byte("asset")
		s.game <- []byte("game")
	}
	for i := range 10 {
		want := "game"
		if i >= 5 {
			want = "asset"
		}
		if b, err := s.next(t.Context()); err != nil || string(b) != want {
			t.Fatalf("message %d: %s, %v", i, b, err)
		}
	}
}

func TestIdleSessionIsDropped(t *testing.T) {
	addr, id := fakeServer(t, echo)
	g, url := start(t, addr, id, func(c *Config) { c.ConnectTimeout = 300 * time.Millisecond })
	wantClose(t, mustDial(t, url), websocket.StatusPolicyViolation) // never opens the game stream
	waitIdle(t, g)
}

func TestShutdownTellsTheBrowser(t *testing.T) {
	addr, id := fakeServer(t, echo)
	g, err := New(Config{Upstream: addr, ServerID: id, Origins: []string{"https://play.test"}, MaxSessions: 1, MaxPending: 1,
		MaxPerIP: 1, MaxPendingPerIP: 1, ConnectsPerMinute: 1, ConnectTimeout: time.Second, LoginTimeout: time.Minute, WriteTimeout: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	served := make(chan error, 1)
	go func() { served <- g.Serve(ctx, l) }()
	c := mustDial(t, "http://"+l.Addr().String())
	write(t, c, opOpen, 1, []byte{kindGame})
	cancel()
	wantClose(t, c, websocket.StatusGoingAway)
	if err := <-served; err != nil {
		t.Fatal(err)
	}
	waitIdle(t, g)
}

func TestConfigRejectsLooseOrigins(t *testing.T) {
	for _, o := range []string{"play.test", "https://play.test/", "*", "ftp://play.test"} {
		if _, err := New(Config{Upstream: "x:1", ServerID: strings.Repeat("ab", 32), Origins: []string{o}, MaxSessions: 1, MaxPending: 1,
			MaxPerIP: 1, MaxPendingPerIP: 1, ConnectsPerMinute: 1, ConnectTimeout: 1, LoginTimeout: 1, WriteTimeout: 1}); err == nil {
			t.Errorf("%q accepted", o)
		}
	}
}

func TestClientAddr(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.RemoteAddr = "[2001:db8:1:2:3:4:5:6]:99"
	r.Header.Set("CF-Connecting-IP", "::ffff:192.0.2.7")
	if ip, ok := clientAddr(r, ""); !ok || ip.String() != "2001:db8:1:2::" {
		t.Fatal(ip, ok)
	}
	if ip, ok := clientAddr(r, "CF-Connecting-IP"); !ok || ip.String() != "192.0.2.7" {
		t.Fatal(ip, ok)
	}
	if _, ok := clientAddr(r, "X-Missing"); ok {
		t.Fatal("missing header accepted")
	}
}

func TestLoginScanner(t *testing.T) {
	long := append([]byte{0x80, 0x80, 0x01, 0}, make([]byte, 0x8000)...)
	compressed := []byte{0, 6, cmdCompressed, cmdPlayer, 0, 0, 0, 0}
	other := binary.BigEndian.AppendUint16(nil, 3)
	other = append(other, 1, cmdPlayer, cmdPlayer) // PLAYER's number inside a body
	for name, tc := range map[string]struct {
		in   []byte
		want bool
	}{
		"plain":      {append(append(bytes.Clone(long), other...), 0, 1, cmdPlayer), true},
		"compressed": {append(bytes.Clone(other), compressed...), true},
		"absent":     {append(bytes.Clone(long), other...), false},
	} {
		for _, size := range []int{1, 2, 3, 7, 1 << 20} {
			var s loginScanner
			for b := tc.in; len(b) > 0; {
				n := min(size, len(b))
				s.feed(b[:n])
				b = b[n:]
			}
			if s.Done != tc.want {
				t.Errorf("%s in pieces of %d: %v", name, size, s.Done)
			}
		}
	}
}
