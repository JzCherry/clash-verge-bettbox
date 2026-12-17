//go:build !windows

package main

import (
	"os"
	"time"
)

func watchParentProcess(pid int, done chan<- struct{}) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for range ticker.C {
		if os.Getppid() != pid {
			close(done)
			return
		}
	}
}
