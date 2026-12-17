//go:build !windows

package nodeproxy

func detectPhysicalDefaultInterface(tunDevice string) (string, bool) {
	return "", false
}
