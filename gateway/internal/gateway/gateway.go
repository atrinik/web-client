package gateway

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/quic-go/quic-go"
)

const (
	alpn             = "atrinik/2"
	maxAssetStreams  = 3
	maxAssetRequest  = 4 << 10
	pingInterval     = 20 * time.Second
	shutdownTimeout  = 5 * time.Second
	tcpWriteBuffer   = 64 << 10
	errCodeCancelled = 2 // Classic's "cancelled" stream reset code
)

// Config selects the one server a gateway serves and its limits.
type Config struct {
	Upstream       string   // host:port of the Classic server
	ServerID       string   // SHA-256 of its certificate, hexadecimal
	Origins        []string // exact page origins, such as https://play.atrinik.com
	ClientIPHeader string
	PageDir        string // optional: a built page to serve at /

	MaxSessions, MaxPending      int
	MaxPerIP, MaxPendingPerIP    int
	ConnectsPerMinute            int
	ConnectTimeout, LoginTimeout time.Duration
	WriteTimeout                 time.Duration
	Logger                       *slog.Logger

	// RecordDir, for development only, keeps what a local server sends on each
	// game stream in a file there. See recorder.go.
	RecordDir string
}

// Gateway is an http.Handler for one Classic server.
type Gateway struct {
	cfg     Config
	pin     [sha256.Size]byte
	origins map[string]bool
	limits  *limiter
	mux     *http.ServeMux

	stopping context.Context // done once Serve is shutting down
	stop     context.CancelFunc
	sessions sync.WaitGroup
}

// New validates cfg.
func New(cfg Config) (*Gateway, error) {
	raw, err := hex.DecodeString(cfg.ServerID)
	if err != nil || len(raw) != sha256.Size {
		return nil, errors.New("server ID must be 64 hexadecimal digits")
	}
	if cfg.Upstream == "" || len(cfg.Origins) == 0 {
		return nil, errors.New("upstream and at least one origin are required")
	}
	if cfg.MaxSessions < 1 || cfg.MaxPending < 1 || cfg.MaxPerIP < 1 || cfg.MaxPendingPerIP < 1 || cfg.ConnectsPerMinute < 1 ||
		cfg.ConnectTimeout <= 0 || cfg.LoginTimeout <= 0 || cfg.WriteTimeout <= 0 {
		return nil, errors.New("limits and timeouts must be positive")
	}
	if cfg.RecordDir != "" {
		if err := checkRecording(cfg); err != nil {
			return nil, err
		}
	}
	if cfg.Logger == nil {
		cfg.Logger = slog.New(slog.DiscardHandler)
	}
	g := &Gateway{cfg: cfg, mux: http.NewServeMux(), limits: &limiter{
		maxTotal: cfg.MaxSessions, maxPending: cfg.MaxPending, maxPerIP: cfg.MaxPerIP,
		maxPendingPerIP: cfg.MaxPendingPerIP, perMinute: float64(cfg.ConnectsPerMinute),
		now: time.Now, ips: map[netip.Addr]*ipState{},
	}, origins: map[string]bool{}}
	copy(g.pin[:], raw)
	for _, o := range cfg.Origins {
		u, err := url.Parse(o)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" || u.Scheme+"://"+u.Host != o {
			return nil, fmt.Errorf("origin %q must look like https://play.example.org", o)
		}
		g.origins[strings.ToLower(o)] = true
	}
	g.stopping, g.stop = context.WithCancel(context.Background())
	g.mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Atrinik-Sessions", strconv.Itoa(g.limits.sessions()))
		_, _ = io.WriteString(w, "ok\n")
	})
	g.mux.HandleFunc("GET /v1/info", g.info)
	g.mux.HandleFunc("GET /v1/connect", g.connect)
	if cfg.PageDir != "" {
		files, err := page(cfg.PageDir)
		if err != nil {
			return nil, fmt.Errorf("page: %w", err)
		}
		g.mux.Handle("GET /", files)
	}
	return g, nil
}

func (g *Gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) { g.mux.ServeHTTP(w, r) }

// Serve accepts connections until ctx ends, then tells every browser and server
// that their session is over.
func (g *Gateway) Serve(ctx context.Context, l net.Listener) error {
	if g.cfg.RecordDir != "" && !loopback(l.Addr().String()) {
		return errRecordAddress
	}
	srv := &http.Server{
		Handler: g, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: time.Minute, MaxHeaderBytes: 16 << 10,
		ConnContext: func(ctx context.Context, c net.Conn) context.Context {
			// Queued asset data delays the game data behind it, so queue little.
			if t, ok := c.(*net.TCPConn); ok {
				_ = t.SetWriteBuffer(tcpWriteBuffer)
			}
			return ctx
		},
	}
	failed := make(chan error, 1)
	go func() { failed <- srv.Serve(l) }()
	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}
	g.stop()
	sctx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()
	_ = srv.Shutdown(sctx) // leaves WebSockets alone, so wait for those as well
	done := make(chan struct{})
	go func() { g.sessions.Wait(); close(done) }()
	select {
	case <-done:
	case <-sctx.Done():
	}
	return srv.Close()
}

func (g *Gateway) info(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"schema": "atrinik-web-gateway-v1", "serverId": hex.EncodeToString(g.pin[:]),
	})
}

func (g *Gateway) dial(ctx context.Context) (*quic.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, g.cfg.ConnectTimeout)
	defer cancel()
	defer context.AfterFunc(g.stopping, cancel)()
	return quic.DialAddr(ctx, g.cfg.Upstream, &tls.Config{
		MinVersion: tls.VersionTLS13,
		NextProtos: []string{alpn},
		// Classic servers are identified by certificate fingerprint, not by a
		// public CA. TLS still proves possession of the key.
		InsecureSkipVerify: true, //nolint:gosec // pinned in VerifyConnection
		VerifyConnection: func(cs tls.ConnectionState) error {
			if len(cs.PeerCertificates) == 0 || sha256.Sum256(cs.PeerCertificates[0].Raw) != g.pin {
				return errWrongServer
			}
			return nil
		},
	}, &quic.Config{
		HandshakeIdleTimeout: g.cfg.ConnectTimeout,
		MaxIdleTimeout:       5 * time.Second,
		KeepAlivePeriod:      2 * time.Second,
		// Bounds what a slow browser can make the gateway hold. The connection
		// window exceeds what every asset stream can fill together, from the
		// start, so unread assets never stop the server from sending game data.
		InitialStreamReceiveWindow: 256 << 10, MaxStreamReceiveWindow: 512 << 10,
		InitialConnectionReceiveWindow: 2 << 20, MaxConnectionReceiveWindow: 2 << 20,
		MaxIncomingStreams: -1, MaxIncomingUniStreams: -1,
	})
}

func (g *Gateway) connect(w http.ResponseWriter, r *http.Request) {
	g.sessions.Add(1)
	defer g.sessions.Done()
	if !g.origins[strings.ToLower(r.Header.Get("Origin"))] {
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	ip, ok := clientAddr(r, g.cfg.ClientIPHeader)
	if !ok {
		http.Error(w, "client address unavailable", http.StatusBadRequest)
		return
	}
	if refusal := g.limits.admit(ip); refusal != "" {
		if n := g.limits.refusals(); n > 0 {
			g.cfg.Logger.Warn("sessions refused", "count", n, "latest", refusal)
		}
		http.Error(w, "too many connections", http.StatusTooManyRequests)
		return
	}
	s := &session{g: g, ip: ip, pumps: make(chan struct{}, maxAssetStreams+2), streams: map[uint16]*stream{}, game: make(chan []byte), bulk: make(chan []byte)}
	defer func() { g.limits.release(ip, !s.loggedIn.Load()) }()

	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		Subprotocols: []string{Subprotocol}, CompressionMode: websocket.CompressionDisabled,
		InsecureSkipVerify: true, // The origin is checked above, without the library's same-host exception.
	})
	if err != nil {
		return // Accept has answered.
	}
	defer func() { _ = ws.CloseNow() }()
	if ws.Subprotocol() != Subprotocol {
		_ = ws.Close(websocket.StatusPolicyViolation, "subprotocol required")
		return
	}
	ws.SetReadLimit(maxClientMsg)

	conn, err := g.dial(r.Context())
	if err != nil {
		if g.stopping.Err() != nil {
			_ = ws.Close(closeStatus(errStopping))
			return
		}
		// Raw network errors can hold addresses.
		reason := "unreachable"
		if errors.Is(err, errWrongServer) {
			reason = errWrongServer.Error()
		}
		g.cfg.Logger.Error("game server unavailable", "reason", reason)
		_ = ws.Close(websocket.StatusTryAgainLater, "game server unavailable")
		return
	}
	s.ws, s.conn = ws, conn
	start := time.Now()
	err = s.run(r.Context())
	_, reason := closeStatus(err)
	// No address, account or payload is ever logged.
	g.cfg.Logger.Info("session ended", "reason", reason, "loggedIn", s.loggedIn.Load(),
		"seconds", int(time.Since(start).Seconds()))
}

var (
	errClientGone   = errors.New("client closed")
	errServerClosed = errors.New("server closed")
	errLoginTimeout = errors.New("login timed out")
	errProtocol     = errors.New("protocol violation")
	errStopping     = errors.New("gateway restarting")
	errWrongServer  = errors.New("certificate does not match the server ID")
)

func closeStatus(err error) (websocket.StatusCode, string) {
	switch {
	case errors.Is(err, errClientGone):
		return websocket.StatusNormalClosure, errClientGone.Error()
	case errors.Is(err, errProtocol):
		return websocket.StatusPolicyViolation, errProtocol.Error()
	case errors.Is(err, errLoginTimeout):
		return websocket.StatusPolicyViolation, errLoginTimeout.Error()
	case errors.Is(err, errStopping):
		return websocket.StatusGoingAway, errStopping.Error()
	default:
		return websocket.StatusGoingAway, errServerClosed.Error()
	}
}

type stream struct {
	id     uint16
	kind   byte
	q      *quic.Stream
	sent   int
	closed atomic.Bool // the browser finished sending
}

type session struct {
	g    *Gateway
	ip   netip.Addr
	ws   *websocket.Conn
	conn *quic.Conn

	mu      sync.Mutex
	streams map[uint16]*stream
	hadGame bool

	// A slot per running pump. An ended stream keeps its slot until the browser
	// has been told, so opening streams faster than that waits. One slot more
	// than allowed streams lets open refuse the extra one.
	pumps chan struct{}

	game, bulk chan []byte // to the browser; game data goes first
	loggedIn   atomic.Bool
}

// run copies until either side ends and returns why.
func (s *session) run(parent context.Context) error {
	ctx, cancel := context.WithCancelCause(parent)
	defer cancel(nil)
	defer context.AfterFunc(s.g.stopping, func() { cancel(errStopping) })()
	// Once there is a game stream, its pump ends the session, after passing on
	// what the server said last.
	defer context.AfterFunc(s.conn.Context(), func() {
		if !s.gameOpen() {
			cancel(errServerClosed)
		}
	})()
	idle := time.AfterFunc(s.g.cfg.ConnectTimeout, func() {
		if !s.gameOpen() {
			cancel(errLoginTimeout)
		}
	})
	defer idle.Stop()
	login := time.AfterFunc(s.g.cfg.LoginTimeout, func() {
		if !s.loggedIn.Load() {
			cancel(errLoginTimeout)
		}
	})
	defer login.Stop()

	var wg sync.WaitGroup
	// WebSocket calls take the parent context: cancelling one would drop the
	// connection before the browser learns why the session ended.
	written := make(chan struct{})
	wg.Go(func() {
		defer close(written)
		cancel(s.writeLoop(ctx, parent))
	})
	wg.Go(func() { cancel(s.pingLoop(ctx, parent)) })
	wg.Go(func() { cancel(s.readLoop(ctx, parent, &wg, cancel)) })
	<-ctx.Done()
	err := context.Cause(ctx)
	_ = s.conn.CloseWithError(0, "") // unblocks stream reads and writes
	<-written                        // the close must not overtake the last message
	code, reason := closeStatus(err)
	_ = s.ws.Close(code, reason)
	_ = s.ws.CloseNow()
	wg.Wait()
	return err
}

func (s *session) gameOpen() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.hadGame
}

func (s *session) writeLoop(ctx, parent context.Context) error {
	if err := s.write(parent, encode(opHello, 0, []byte{muxVersion})); err != nil {
		return err
	}
	for {
		b, err := s.next(ctx)
		if err != nil {
			return err
		}
		if err := s.write(parent, b); err != nil {
			return err
		}
	}
}

// next returns the next message for the browser, waiting game data first.
func (s *session) next(ctx context.Context) ([]byte, error) {
	select {
	case b := <-s.game:
		return b, nil
	default:
	}
	select {
	case b := <-s.game:
		return b, nil
	case b := <-s.bulk:
		return b, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (s *session) write(ctx context.Context, b []byte) error {
	ctx, cancel := context.WithTimeout(ctx, s.g.cfg.WriteTimeout)
	defer cancel()
	if err := s.ws.Write(ctx, websocket.MessageBinary, b); err != nil {
		return fmt.Errorf("%w: write: %w", errClientGone, err)
	}
	return nil
}

func (s *session) pingLoop(ctx, parent context.Context) error {
	t := time.NewTicker(pingInterval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-t.C:
			pctx, cancel := context.WithTimeout(parent, pingInterval)
			err := s.ws.Ping(pctx)
			cancel()
			if err != nil {
				return fmt.Errorf("%w: ping: %w", errClientGone, err)
			}
		}
	}
}

func (s *session) readLoop(ctx, parent context.Context, wg *sync.WaitGroup, end context.CancelCauseFunc) error {
	for {
		typ, b, err := s.ws.Read(parent)
		if err != nil {
			return fmt.Errorf("%w: read: %w", errClientGone, err)
		}
		if typ != websocket.MessageBinary {
			return errProtocol
		}
		m, err := decode(b)
		if err != nil {
			return errProtocol
		}
		if m.op == opOpen {
			select {
			case s.pumps <- struct{}{}:
			case <-ctx.Done():
				return ctx.Err()
			}
			st, err := s.open(ctx, m.stream, m.payload[0])
			if err != nil {
				return err
			}
			wg.Go(func() {
				defer func() { <-s.pumps }()
				s.pump(ctx, st)
				if st.kind == kindGame {
					end(errServerClosed) // the game stream is the session
				}
			})
			continue
		}
		s.mu.Lock()
		st := s.streams[m.stream]
		s.mu.Unlock()
		if st == nil {
			continue // it ended on the server's side while this was in flight
		}
		if err := s.forward(st, m); err != nil {
			return err
		}
	}
}

func (s *session) open(ctx context.Context, id uint16, kind byte) (*stream, error) {
	s.mu.Lock()
	assets := 0
	for _, st := range s.streams {
		if st.kind != kindGame {
			assets++
		}
	}
	bad := s.streams[id] != nil || (kind == kindGame && s.hadGame) ||
		(kind != kindGame && (!s.hadGame || assets >= maxAssetStreams))
	s.mu.Unlock()
	if bad {
		return nil, fmt.Errorf("%w: stream open refused", errProtocol)
	}
	octx, cancel := context.WithTimeout(ctx, s.g.cfg.ConnectTimeout)
	defer cancel()
	q, err := s.conn.OpenStreamSync(octx)
	if err != nil {
		return nil, errServerClosed
	}
	_ = q.SetWriteDeadline(time.Now().Add(s.g.cfg.WriteTimeout))
	if _, err := q.Write(preface(kind)); err != nil {
		return nil, errServerClosed
	}
	st := &stream{id: id, kind: kind, q: q}
	s.mu.Lock()
	s.streams[id] = st
	s.hadGame = s.hadGame || kind == kindGame
	s.mu.Unlock()
	return st, nil
}

func (s *session) forward(st *stream, m message) error {
	if st.closed.Load() {
		if m.op == opReset {
			st.q.CancelRead(errCodeCancelled)
			return nil
		}
		return errProtocol
	}
	switch m.op {
	case opData:
		st.sent += len(m.payload)
		if st.kind != kindGame && st.sent > maxAssetRequest {
			return errProtocol // asset requests are tiny, so they never block the loop
		}
		_ = st.q.SetWriteDeadline(time.Now().Add(s.g.cfg.WriteTimeout))
		if _, err := st.q.Write(m.payload); err != nil && st.kind == kindGame {
			return errServerClosed
		}
	case opFin:
		st.closed.Store(true)
		_ = st.q.Close()
	case opReset:
		st.closed.Store(true)
		code := quic.StreamErrorCode(binary.BigEndian.Uint32(m.payload))
		st.q.CancelWrite(code)
		st.q.CancelRead(code)
	}
	return nil
}

// pump copies one server stream to the browser. Unbuffered channels carry the
// browser's backpressure to QUIC flow control.
func (s *session) pump(ctx context.Context, st *stream) {
	out := s.bulk
	if st.kind == kindGame {
		out = s.game
	}
	send := func(b []byte) bool {
		select {
		case out <- b:
			return true
		case <-ctx.Done():
			return false
		}
	}
	var rec *recording
	if st.kind == kindGame {
		rec = s.g.startRecording()
		defer rec.close()
	}
	var scan loginScanner
	buf := make([]byte, readChunk)
	for {
		n, err := st.q.Read(buf)
		if n > 0 {
			rec.write(buf[:n])
			if st.kind == kindGame && !scan.Done {
				scan.feed(buf[:n])
				if scan.Done && s.loggedIn.CompareAndSwap(false, true) {
					s.g.limits.loggedIn(s.ip)
				}
			}
			if !send(encode(opData, st.id, buf[:n])) {
				return
			}
		}
		if err == nil {
			continue
		}
		s.mu.Lock()
		delete(s.streams, st.id)
		s.mu.Unlock()
		if errors.Is(err, io.EOF) {
			if !st.closed.Load() {
				// Answered before the browser finished asking. An unfinished
				// request would hold one of the server's stream slots forever.
				st.q.CancelWrite(errCodeCancelled)
			}
			send(encode(opFin, st.id, nil))
			return
		}
		code := uint32(errCodeCancelled)
		var se *quic.StreamError
		if errors.As(err, &se) {
			code = uint32(se.ErrorCode) //nolint:gosec // Classic codes are small
		}
		st.q.CancelWrite(quic.StreamErrorCode(code))
		send(encode(opReset, st.id, binary.BigEndian.AppendUint32(nil, code)))
		return
	}
}
