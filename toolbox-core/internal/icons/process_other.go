//go:build !windows

package icons

func resolvePlatformExecutable(string) string {
	return ""
}

func extractProcessIconPNG(string) ([]byte, bool) {
	return nil, false
}
