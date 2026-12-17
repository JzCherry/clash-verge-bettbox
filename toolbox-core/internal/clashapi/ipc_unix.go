//go:build !windows

package clashapi

import (
	"context"
	"net"
	"time"
)

func dialIPC(ctx context.Context, sockPath string) (net.Conn, error) {
	d := net.Dialer{Timeout: 3 * time.Second}
	return d.DialContext(ctx, "unix", sockPath)
}
