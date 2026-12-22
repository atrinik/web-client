// Package gateway bridges one browser WebSocket to one Classic game server
// over certificate-pinned QUIC.
package gateway

import (
	"encoding/binary"
	"errors"
)

// Subprotocol is the WebSocket subprotocol a browser must offer.
const Subprotocol = "atrinik-web.v1"

// Mux message layout, big-endian: op u8, stream u16, payload.
// docs/GATEWAY.md is the contract.
const (
	opHello byte = 0 // gateway -> browser; stream 0; payload: mux version u8
	opOpen  byte = 1 // browser -> gateway; payload: stream kind u8
	opData  byte = 2 // both ways
	opFin   byte = 3 // both ways; no payload
	opReset byte = 4 // both ways; payload: error code u32
)

const (
	muxVersion   = 1
	muxHeader    = 3
	maxClientMsg = 128 << 10
	readChunk    = 32 << 10
)

// Classic typed-stream roles.
const (
	kindGame      byte = 1
	kindAsset     byte = 2
	kindFaceBatch byte = 3
)

func preface(kind byte) []byte {
	return []byte{'A', 'T', 'R', 'N', kind, 0, 0, 1}
}

type message struct {
	op      byte
	stream  uint16
	payload []byte
}

var errMalformed = errors.New("malformed mux message")

func decode(b []byte) (message, error) {
	if len(b) < muxHeader {
		return message{}, errMalformed
	}
	m := message{op: b[0], stream: binary.BigEndian.Uint16(b[1:]), payload: b[muxHeader:]}
	ok := m.stream != 0
	switch m.op {
	case opOpen:
		ok = ok && len(m.payload) == 1 && m.payload[0] >= kindGame && m.payload[0] <= kindFaceBatch
	case opData:
		ok = ok && len(m.payload) > 0
	case opFin:
		ok = ok && len(m.payload) == 0
	case opReset:
		ok = ok && len(m.payload) == 4
	default:
		ok = false
	}
	if !ok {
		return message{}, errMalformed
	}
	return m, nil
}

func encode(op byte, stream uint16, payload []byte) []byte {
	b := make([]byte, muxHeader+len(payload))
	b[0] = op
	binary.BigEndian.PutUint16(b[1:], stream)
	copy(b[muxHeader:], payload)
	return b
}

// Classic server-to-client command IDs the gateway recognises. It reads no
// other packet content.
const (
	cmdPlayer     = 11
	cmdCompressed = 22
)

// loginScanner watches the server's framing for the PLAYER command, which
// marks the end of the login phase, without buffering packets.
type loginScanner struct {
	header [3]byte
	have   int
	left   int // body bytes left in the current frame
	pos    int // body bytes already seen
	first  byte
	Done   bool
}

func (s *loginScanner) feed(b []byte) {
	for len(b) > 0 && !s.Done {
		if s.left == 0 {
			s.header[s.have] = b[0]
			s.have++
			b = b[1:]
			long := s.header[0]&0x80 != 0
			switch {
			case !long && s.have == 2:
				s.left = int(s.header[0])<<8 | int(s.header[1])
			case long && s.have == 3:
				s.left = int(s.header[0]&0x7F)<<16 | int(s.header[1])<<8 | int(s.header[2])
			default:
				continue
			}
			s.have, s.pos = 0, 0
			continue
		}
		if s.pos == 0 {
			s.first = b[0]
			s.Done = s.first == cmdPlayer
		} else if s.pos == 1 && s.first == cmdCompressed {
			s.Done = b[0] == cmdPlayer
		}
		n := 1
		if s.pos >= 1 {
			n = min(len(b), s.left)
		}
		s.pos += n
		s.left -= n
		b = b[n:]
	}
}
