//go:build windows

package clashapi

import (
	"context"
	"net"
	"time"

	"github.com/tailscale/go-winio"
)

func dialIPC(ctx context.Context, pipePath string) (net.Conn, error) {
	dialCtx := ctx
	var cancel context.CancelFunc
	if _, hasDeadline := ctx.Deadline(); !hasDeadline {
		dialCtx, cancel = context.WithTimeout(ctx, 3*time.Second)
		defer cancel()
	}
	return winio.DialPipeContext(dialCtx, pipePath)
}
