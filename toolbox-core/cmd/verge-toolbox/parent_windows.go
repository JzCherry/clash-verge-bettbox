//go:build windows

package main

import (
	"syscall"
	"time"
)

const processSynchronize = 0x00100000

func watchParentProcess(pid int, done chan<- struct{}) {
	handle, err := syscall.OpenProcess(processSynchronize, false, uint32(pid))
	if err != nil {
		// 无法打开父进程句柄时回退为轻量级轮询检查
		ticker := time.NewTicker(2 * time.Second)
		defer ticker.Stop()
		for range ticker.C {
			h, err := syscall.OpenProcess(processSynchronize, false, uint32(pid))
			if err != nil {
				close(done)
				return
			}
			_ = syscall.CloseHandle(h)
		}
		return
	}
	defer func() { _ = syscall.CloseHandle(handle) }()

	// 阻塞等待父进程句柄变为 signaled（父进程退出）
	_, _ = syscall.WaitForSingleObject(handle, syscall.INFINITE)
	close(done)
}
