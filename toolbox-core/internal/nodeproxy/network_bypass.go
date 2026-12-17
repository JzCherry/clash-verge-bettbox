package nodeproxy

import (
	"net"
	"net/netip"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/metacubex/mihomo/component/dialer"
	"github.com/metacubex/mihomo/component/iface"
	"github.com/metacubex/mihomo/component/resolver"
	"github.com/metacubex/mihomo/dns"
	"gopkg.in/yaml.v3"
)

const bypassCacheTTL = 3 * time.Second

type physicalInterfaceFinder struct {
	mu              sync.Mutex
	explicitIface   string
	tunDevice       string
	cachedIface     string
	cachedTunActive bool
	cachedAt        time.Time
}

var (
	bypassFinder = &physicalInterfaceFinder{}
	dnsOnce      sync.Mutex
	lastDNSSig   string
)

func (f *physicalInterfaceFinder) setConfig(explicitIface, tunDevice string) {
	f.mu.Lock()
	f.explicitIface = strings.TrimSpace(explicitIface)
	f.tunDevice = strings.TrimSpace(tunDevice)
	f.cachedAt = time.Time{}
	f.mu.Unlock()
}

func (f *physicalInterfaceFinder) FindInterfaceName(destination netip.Addr) string {
	if destination.IsValid() && (destination.IsLoopback() || destination.IsLinkLocalUnicast()) {
		return ""
	}

	f.mu.Lock()
	explicit := f.explicitIface
	tunDev := f.tunDevice
	stale := f.cachedAt.IsZero() || time.Since(f.cachedAt) > bypassCacheTTL
	cachedIface := f.cachedIface
	cachedTunActive := f.cachedTunActive
	f.mu.Unlock()

	if explicit != "" {
		return explicit
	}

	if stale {
		detected, tunActive := detectPhysicalDefaultInterface(tunDev)
		f.mu.Lock()
		prev := f.cachedIface
		f.cachedIface = detected
		f.cachedTunActive = tunActive
		f.cachedAt = time.Now()
		f.mu.Unlock()
		if prev != detected {
			iface.FlushCache()
		}
		cachedIface = detected
		cachedTunActive = tunActive
	}

	if !cachedTunActive || cachedIface == "" {
		return ""
	}

	if destination.IsValid() && destination.IsPrivate() {
		if resolved, err := iface.ResolveInterfaceByAddr(destination); err == nil && resolved != nil {
			if netIfi, nErr := net.InterfaceByIndex(resolved.Index); nErr == nil && !isTunInterface(*netIfi, tunDev) {
				return resolved.Name
			}
		}
	}

	return cachedIface
}

func isTunInterface(ifi net.Interface, tunDevice string) bool {
	if tunDevice != "" && strings.EqualFold(ifi.Name, tunDevice) {
		return true
	}
	lower := strings.ToLower(strings.TrimSpace(ifi.Name))
	if lower == "meta" ||
		strings.Contains(lower, "mihomo") ||
		strings.Contains(lower, "clash") ||
		strings.Contains(lower, "verge") ||
		strings.Contains(lower, "wintun") ||
		strings.Contains(lower, "sing-tun") ||
		strings.HasPrefix(lower, "utun") ||
		strings.HasPrefix(lower, "tun") {
		return true
	}

	addrs, err := ifi.Addrs()
	if err != nil {
		return false
	}
	for _, addr := range addrs {
		ipNet, ok := addr.(*net.IPNet)
		if !ok {
			continue
		}
		if ip4 := ipNet.IP.To4(); ip4 != nil && ip4[0] == 198 && (ip4[1] == 18 || ip4[1] == 19) {
			return true
		}
	}
	return false
}

// ConfigureDirectBypass configures physical-interface binding (to bypass TUN
// loopback) and a direct non-FakeIP DNS resolver for standalone node dialing.
func ConfigureDirectBypass(configPath, explicitIface, tunDevice string) {
	bypassFinder.setConfig(explicitIface, tunDevice)
	dialer.DefaultInterfaceFinder.Store(bypassFinder)
	if strings.TrimSpace(explicitIface) != "" {
		dialer.DefaultInterface.Store(strings.TrimSpace(explicitIface))
	} else {
		dialer.DefaultInterface.Store("")
	}
	iface.FlushCache()

	servers := collectDirectNameServers(configPath)
	sig := buildServerSignature(servers)

	dnsOnce.Lock()
	changed := sig != lastDNSSig || resolver.DefaultResolver == nil
	if changed {
		r := dns.NewResolver(dns.Config{
			Main:    servers,
			Default: servers,
			IPv6:    false,
		})
		resolver.DefaultResolver = r.Resolver
		resolver.ProxyServerHostResolver = r.Resolver
		resolver.DirectHostResolver = r.Resolver
		lastDNSSig = sig
	}
	dnsOnce.Unlock()
}

func buildServerSignature(servers []dns.NameServer) string {
	var b strings.Builder
	for _, s := range servers {
		b.WriteString(s.Net)
		b.WriteByte('|')
		b.WriteString(s.Addr)
		b.WriteByte(';')
	}
	return b.String()
}

func isPublicOrRoutableDNSIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsValid() || ip.IsLoopback() || ip.IsUnspecified() || ip.IsLinkLocalUnicast() {
		return false
	}
	if ip.Is4() {
		b := ip.As4()
		if b[0] == 198 && (b[1] == 18 || b[1] == 19) {
			return false
		}
	}
	return true
}

func collectDirectNameServers(configPath string) []dns.NameServer {
	seen := map[string]bool{}
	var out []dns.NameServer

	addNameServer := func(netType, addr string) {
		key := netType + "|" + addr
		if seen[key] {
			return
		}
		seen[key] = true
		out = append(out, dns.NameServer{
			Net:  netType,
			Addr: addr,
		})
	}

	addConfiguredServer := func(raw string) {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			return
		}
		lower := strings.ToLower(raw)
		if strings.HasPrefix(lower, "https://") {
			u, err := url.Parse(raw)
			if err != nil {
				return
			}
			host := strings.Trim(u.Hostname(), "[]")
			ip, err := netip.ParseAddr(host)
			if err != nil || !isPublicOrRoutableDNSIP(ip) {
				return
			}
			port := u.Port()
			if port == "" {
				port = "443"
			}
			path := u.Path
			if path == "" {
				path = "/dns-query"
			}
			u.Host = net.JoinHostPort(ip.Unmap().String(), port)
			u.Path = path
			addNameServer("https", u.String())
			return
		}
		if strings.HasPrefix(lower, "tls://") {
			rest := strings.TrimPrefix(raw, raw[:6])
			host := rest
			port := "853"
			if h, p, err := net.SplitHostPort(rest); err == nil {
				host = h
				port = p
			}
			ip, err := netip.ParseAddr(strings.Trim(host, "[]"))
			if err != nil || !isPublicOrRoutableDNSIP(ip) {
				return
			}
			addNameServer("tls", net.JoinHostPort(ip.Unmap().String(), port))
		}
	}

	if strings.TrimSpace(configPath) != "" {
		if raw, err := os.ReadFile(configPath); err == nil {
			var doc struct {
				DNS struct {
					DefaultNameserver     []string `yaml:"default-nameserver"`
					ProxyServerNameserver []string `yaml:"proxy-server-nameserver"`
				} `yaml:"dns"`
			}
			if yaml.Unmarshal(raw, &doc) == nil {
				for _, s := range doc.DNS.ProxyServerNameserver {
					addConfiguredServer(s)
				}
				for _, s := range doc.DNS.DefaultNameserver {
					addConfiguredServer(s)
				}
			}
		}
	}

	// Strict-route on Windows blocks outbound TCP/UDP port 53 from non-core
	// processes, so use literal-IP DoH (443) and DoT (853) as primary resolvers.
	defaults := []dns.NameServer{
		{Net: "https", Addr: "https://223.5.5.5:443/dns-query"},
		{Net: "tls", Addr: "223.5.5.5:853"},
		{Net: "https", Addr: "https://223.6.6.6:443/dns-query"},
		{Net: "tls", Addr: "1.12.12.12:853"},
		{Net: "https", Addr: "https://1.12.12.12:443/dns-query"},
		{Net: "https", Addr: "https://1.1.1.1:443/dns-query"},
		{Net: "tls", Addr: "8.8.8.8:853"},
	}
	for _, d := range defaults {
		addNameServer(d.Net, d.Addr)
	}
	return out
}
