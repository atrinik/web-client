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
	maxTotal, maxPending, maxPerIP int
	perMinute                      float64
	now                            func() time.Time

	mu             sync.Mutex
	total, pending int
	ips            map[netip.Addr]*ipState
}

type ipState struct {
	active int
	tokens float64
	last   time.Time
}

// admit reserves one pending session, or names the limit that refused it.
func (l *limiter) admit(ip netip.Addr) (refusal string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	l.sweep(now)
	st := l.ips[ip]
	if st == nil {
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
	case l.total >= l.maxTotal:
		return "total"
	case l.pending >= l.maxPending:
		return "pending"
	}
	st.tokens--
	st.active++
	l.total++
	l.pending++
	return ""
}

func (l *limiter) loggedIn() {
	l.mu.Lock()
	l.pending--
	l.mu.Unlock()
}

func (l *limiter) release(ip netip.Addr, pending bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.total--
	if pending {
		l.pending--
	}
	if st := l.ips[ip]; st != nil {
		st.active--
	}
}

// sweep forgets idle addresses once their allowance has refilled.
func (l *limiter) sweep(now time.Time) {
	if len(l.ips) < 1024 {
		return
	}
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
