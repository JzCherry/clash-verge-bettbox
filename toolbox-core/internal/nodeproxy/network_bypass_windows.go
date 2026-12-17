//go:build windows

package nodeproxy

import (
	"encoding/binary"
	"net"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	modIphlpapi          = windows.NewLazySystemDLL("iphlpapi.dll")
	procGetIpForwardTable = modIphlpapi.NewProc("GetIpForwardTable")
)

const mibIPForwardRowSize = 56

// detectPhysicalDefaultInterface inspects the Windows IPv4 routing table and
// network interfaces to find the lowest-metric physical interface when a TUN
// virtual adapter is active.
func detectPhysicalDefaultInterface(tunDevice string) (string, bool) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return "", false
	}

	byIndex := make(map[int]net.Interface, len(ifaces))
	tunActive := false
	for _, ifi := range ifaces {
		byIndex[ifi.Index] = ifi
		if ifi.Flags&net.FlagUp != 0 && ifi.Flags&net.FlagLoopback == 0 && isTunInterface(ifi, tunDevice) {
			tunActive = true
		}
	}
	if !tunActive {
		return "", false
	}

	var size uint32
	r0, _, _ := procGetIpForwardTable.Call(0, uintptr(unsafe.Pointer(&size)), 0)
	if r0 != uintptr(windows.ERROR_INSUFFICIENT_BUFFER) || size < 4 {
		return "", true
	}

	buf := make([]byte, size)
	r0, _, _ = procGetIpForwardTable.Call(
		uintptr(unsafe.Pointer(&buf[0])),
		uintptr(unsafe.Pointer(&size)),
		0,
	)
	if r0 != 0 || size < 4 {
		return "", true
	}

	numEntries := int(binary.LittleEndian.Uint32(buf[0:4]))
	if numEntries <= 0 {
		return "", true
	}

	bestName := ""
	bestMetric := ^uint32(0)
	bestIndex := ^uint32(0)

	for i := 0; i < numEntries; i++ {
		off := 4 + i*mibIPForwardRowSize
		if off+mibIPForwardRowSize > len(buf) {
			break
		}
		dest := binary.LittleEndian.Uint32(buf[off : off+4])
		mask := binary.LittleEndian.Uint32(buf[off+4 : off+8])
		ifIndex := binary.LittleEndian.Uint32(buf[off+16 : off+20])
		fwdType := binary.LittleEndian.Uint32(buf[off+20 : off+24])
		metric1 := binary.LittleEndian.Uint32(buf[off+36 : off+40])

		// Default route 0.0.0.0/0, ignoring MIB_IPROUTE_TYPE_INVALID (2)
		if dest != 0 || mask != 0 || fwdType == 2 {
			continue
		}

		ifi, ok := byIndex[int(ifIndex)]
		if !ok || ifi.Flags&net.FlagUp == 0 || ifi.Flags&net.FlagLoopback != 0 {
			continue
		}
		if isTunInterface(ifi, tunDevice) || !hasRoutableIPv4(ifi) {
			continue
		}

		if metric1 < bestMetric || (metric1 == bestMetric && ifIndex < bestIndex) {
			bestMetric = metric1
			bestIndex = ifIndex
			bestName = ifi.Name
		}
	}

	return bestName, true
}

func hasRoutableIPv4(ifi net.Interface) bool {
	addrs, err := ifi.Addrs()
	if err != nil {
		return false
	}
	for _, addr := range addrs {
		ipNet, ok := addr.(*net.IPNet)
		if !ok {
			continue
		}
		ip4 := ipNet.IP.To4()
		if ip4 == nil || ip4.IsLoopback() || ip4.IsLinkLocalUnicast() || ip4.IsUnspecified() {
			continue
		}
		return true
	}
	return false
}
