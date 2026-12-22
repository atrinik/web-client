package gateway

import (
	"net"
	"net/http"
	"net/netip"
	"sync"
	"time"
)

// limiter bounds sessions: in total, before login, and per client address.
type limiter struct {
	maxTotal, maxPending      int
	maxPerIP, maxPendingPerIP int
	perMinute                 float64
	now                       func() time.Time

	mu             sync.Mutex
	total, pending int
	ips            map[netip.Addr]*ipState
	swept          time.Time
	refused        int
	reported       time.Time
}

const (
	maxAddresses  = 1 << 16
	sweepInterval = 10 * time.Second
)

type ipState struct {
	active, pending int
	tokens          float64
	last            time.Time
}

// admit reserves one pending session, or names the limit that refused it.
func (l *limiter) admit(ip netip.Addr) (refusal string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	defer func() {
		if refusal != "" {
			l.refused++
		}
	}()
	now := l.now()
	l.sweep(now)
	// Refused requests never add an address, so a flood cannot grow the map.
	switch {
	case l.total >= l.maxTotal:
		return "total"
	case l.pending >= l.maxPending:
		return "pending"
	}
	st := l.ips[ip]
	if st == nil {
		if len(l.ips) >= maxAddresses {
			return "addresses"
		}
		st = &ipState{tokens: l.perMinute, last: now}
		l.ips[ip] = st
	}
	st.tokens = min(l.perMinute, st.tokens+now.Sub(st.last).Minutes()*l.perMinute)
	st.last = now
	switch {
	case st.tokens < 1:
		return "rate"
	case st.active >= l.maxPerIP:
		return "address"
	case st.pending >= l.maxPendingPerIP:
		return "address pending"
	}
	st.tokens--
	st.active++
	st.pending++
	l.total++
	l.pending++
	return ""
}

// refusals returns how many sessions were refused since it last reported, or 0
// when that was a moment ago, so that a flood cannot fill the log.
func (l *limiter) refusals() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if now.Sub(l.reported) < sweepInterval {
		return 0
	}
	n := l.refused
	l.refused, l.reported = 0, now
	return n
}

// sessions returns how many there are, logged in or not.
func (l *limiter) sessions() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.total
}

func (l *limiter) loggedIn(ip netip.Addr) {
	l.mu.Lock()
	l.pending--
	l.ips[ip].pending--
	l.mu.Unlock()
}

func (l *limiter) release(ip netip.Addr, pending bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	st := l.ips[ip] // kept while a session is active
	l.total--
	st.active--
	if pending {
		l.pending--
		st.pending--
	}
}

// sweep forgets idle addresses once their allowance has refilled.
func (l *limiter) sweep(now time.Time) {
	if now.Sub(l.swept) < sweepInterval {
		return
	}
	l.swept = now
	for ip, st := range l.ips {
		if st.active == 0 && now.Sub(st.last) > time.Minute {
			delete(l.ips, ip)
		}
	}
}

// clientAddr returns the limiter key: the address, or the /64 for IPv6. The
// header is read only when the operator names one, because anyone who can reach
// the listener directly can forge it.
func clientAddr(r *http.Request, header string) (netip.Addr, bool) {
	raw := ""
	if header != "" {
		raw = r.Header.Get(header)
	} else if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		raw = host
	}
	ip, err := netip.ParseAddr(raw)
	if err != nil {
		return netip.Addr{}, false
	}
	ip = ip.Unmap().WithZone("")
	if ip.Is6() {
		p, _ := ip.Prefix(64)
		ip = p.Addr()
	}
	return ip, true
}
