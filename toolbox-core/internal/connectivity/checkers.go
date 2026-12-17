package connectivity

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

const (
	browserUA      = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"
	checkTimeout   = 6 * time.Second
	maxBodyBytes   = 256 * 1024
)

var (
	openaiUnsupported = toSet(
		"CN", "HK", "MO", "RU", "IR", "KP", "SY", "CU", "VE", "BY",
		"AF", "SS", "YE", "ZW", "MM", "SD", "SO", "CF",
	)
	claudeUnsupported = toSet(
		"CN", "HK", "MO", "RU", "IR", "KP", "SY", "CU", "BY", "VN",
		"TR", "AF", "SS", "YE", "ZW", "MM", "SD", "SO", "CF", "VE",
	)
	geminiUnsupported = toSet(
		"CN", "CHN", "RU", "RUS", "BY", "BLR", "IR", "IRN", "KP", "PRK",
		"SY", "SYR", "CU", "CUB", "VE", "VEN", "MM", "MMR", "SD", "SDN",
		"AF", "AFG", "SS", "SSD", "YE", "YEM", "ZW", "ZWE",
	)

	netflixRegionRe = regexp.MustCompile(`netflix\.com/([a-z]{2})(?:-[a-z]{2})?/title/`)
	ytGlRe          = regexp.MustCompile(`"INNERTUBE_CONTEXT_GL"\s*:\s*"([A-Z]{2})"`)
	ytCountryRe     = regexp.MustCompile(`"countryCode"\s*:\s*"([A-Z]{2})"`)
	ytReqDomainRe   = regexp.MustCompile(`"REQUEST_DOMAIN"\s*:\s*"([a-zA-Z]{2})"`)
	spotifyPathRe   = regexp.MustCompile(`spotify\.com/([a-z]{2})(?:-[a-z]{2})?/`)
	spotifyGeoRe    = regexp.MustCompile(`geoCountry"?\s*:\s*"([A-Z]{2})"`)
	geminiRegRe     = regexp.MustCompile(`,2,1,200,"([A-Z]{3})"`)
	geminiAltRe     = regexp.MustCompile(`\[1,null,null,\d+,\d+,"([A-Z]{3})"`)
	tiktokViaRe     = regexp.MustCompile(`(?i)oversea-([A-Z]{2})-`)
	steamCcRe       = regexp.MustCompile(`"countrycode"\s*:\s*"([A-Z]{2})"`)
	iqModRe         = regexp.MustCompile(`mod=([a-zA-Z]+)`)
)

// 支持单元测试覆盖端点 URL
var (
	urlNetflixOrig   = "https://www.netflix.com/title/80018499"
	urlNetflixFull   = "https://www.netflix.com/title/81280792"
	urlDisney        = "https://www.disneyplus.com/"
	urlYouTube       = "https://www.youtube.com/premium"
	urlSpotify       = "https://www.spotify.com/signup"
	urlTikTok1       = "https://perfops1.byteperf.com/500b-bench.jpg"
	urlTikTok2       = "https://perfops2.byteperf.com/500b-bench.jpg"
	urlGemini        = "https://gemini.google.com/"
	urlTelegram      = "http://91.108.56.100/"
	urlTelegramAlt   = "https://api.telegram.org/"
	urlGitHub        = "https://github.com/"
	urlReddit        = "https://www.reddit.com/"
	urlWikipedia     = "https://www.wikipedia.org/"
	urlSteam         = "https://store.steampowered.com/"
	urlApple         = "https://www.apple.com/"
	urlPayPal        = "https://www.paypal.com/"
	urlBilibiliZone  = "https://api.bilibili.com/x/web-interface/zone"
	urlBilibiliPlay  = "https://api.bilibili.com/pgc/player/web/playurl?avid=82846771&qn=0&type=&otype=json&ep_id=307247&fourk=1&fnver=0&fnval=16&module=bangumi"
	urlBilibiliTW    = "https://api.bilibili.com/pgc/player/web/playurl?avid=18281381&cid=29892777&qn=0&type=&otype=json&ep_id=183799&fourk=1&fnver=0&fnval=16&module=bangumi"
	urlIqiyi         = "https://www.iq.com/"
	urlMyTvSuper     = "https://www.mytvsuper.com/api/auth/getSession/self/"
	cfTraceTemplate  = "https://%s/cdn-cgi/trace"
)

type checkerFunc func(ctx context.Context, client *http.Client) PlatformResult

type platformDef struct {
	meta    PlatformMeta
	checker checkerFunc
}

func toSet(items ...string) map[string]bool {
	m := make(map[string]bool, len(items))
	for _, it := range items {
		m[it] = true
	}
	return m
}

func platformCatalog() []platformDef {
	return []platformDef{
		// AI
		{
			meta: PlatformMeta{ID: "openai", Name: "ChatGPT / OpenAI", Category: CategoryAI},
			checker: func(ctx context.Context, c *http.Client) PlatformResult {
				return checkCFTrace(ctx, c, PlatformMeta{ID: "openai", Name: "ChatGPT / OpenAI", Category: CategoryAI}, "chatgpt.com", openaiUnsupported)
			},
		},
		{
			meta: PlatformMeta{ID: "claude", Name: "Claude", Category: CategoryAI},
			checker: func(ctx context.Context, c *http.Client) PlatformResult {
				return checkCFTrace(ctx, c, PlatformMeta{ID: "claude", Name: "Claude", Category: CategoryAI}, "api.anthropic.com", claudeUnsupported)
			},
		},
		{
			meta:    PlatformMeta{ID: "gemini", Name: "Gemini", Category: CategoryAI},
			checker: checkGemini,
		},
		{
			meta: PlatformMeta{ID: "grok", Name: "Grok (xAI)", Category: CategoryAI},
			checker: func(ctx context.Context, c *http.Client) PlatformResult {
				return checkCFTrace(ctx, c, PlatformMeta{ID: "grok", Name: "Grok (xAI)", Category: CategoryAI}, "api.x.ai", nil)
			},
		},
		// 流媒体
		{
			meta:    PlatformMeta{ID: "netflix", Name: "Netflix", Category: CategoryStreaming},
			checker: checkNetflix,
		},
		{
			meta:    PlatformMeta{ID: "disney", Name: "Disney+", Category: CategoryStreaming},
			checker: checkDisney,
		},
		{
			meta:    PlatformMeta{ID: "youtube", Name: "YouTube Premium", Category: CategoryStreaming},
			checker: checkYouTube,
		},
		{
			meta:    PlatformMeta{ID: "spotify", Name: "Spotify", Category: CategoryStreaming},
			checker: checkSpotify,
		},
		{
			meta:    PlatformMeta{ID: "tiktok", Name: "TikTok", Category: CategoryStreaming},
			checker: checkTikTok,
		},
		// 常用服务
		{
			meta:    PlatformMeta{ID: "telegram", Name: "Telegram", Category: CategoryService},
			checker: checkTelegram,
		},
		{
			meta:    PlatformMeta{ID: "github", Name: "GitHub", Category: CategoryService},
			checker: func(ctx context.Context, c *http.Client) PlatformResult {
				return checkSimpleHTTP(ctx, c, PlatformMeta{ID: "github", Name: "GitHub", Category: CategoryService}, urlGitHub)
			},
		},
		{
			meta:    PlatformMeta{ID: "reddit", Name: "Reddit", Category: CategoryService},
			checker: func(ctx context.Context, c *http.Client) PlatformResult {
				return checkSimpleHTTP(ctx, c, PlatformMeta{ID: "reddit", Name: "Reddit", Category: CategoryService}, urlReddit)
			},
		},
		{
			meta:    PlatformMeta{ID: "wikipedia", Name: "Wikipedia", Category: CategoryService},
			checker: func(ctx context.Context, c *http.Client) PlatformResult {
				return checkSimpleHTTP(ctx, c, PlatformMeta{ID: "wikipedia", Name: "Wikipedia", Category: CategoryService}, urlWikipedia)
			},
		},
		{
			meta:    PlatformMeta{ID: "steam", Name: "Steam", Category: CategoryService},
			checker: checkSteam,
		},
		{
			meta:    PlatformMeta{ID: "apple", Name: "Apple", Category: CategoryService},
			checker: func(ctx context.Context, c *http.Client) PlatformResult {
				return checkSimpleHTTP(ctx, c, PlatformMeta{ID: "apple", Name: "Apple", Category: CategoryService}, urlApple)
			},
		},
		{
			meta:    PlatformMeta{ID: "paypal", Name: "PayPal", Category: CategoryService},
			checker: func(ctx context.Context, c *http.Client) PlatformResult {
				return checkSimpleHTTP(ctx, c, PlatformMeta{ID: "paypal", Name: "PayPal", Category: CategoryService}, urlPayPal)
			},
		},
		// 国内 / 港澳台
		{
			meta:    PlatformMeta{ID: "bilibili", Name: "Bilibili", Category: CategoryCNHK},
			checker: checkBilibili,
		},
		{
			meta:    PlatformMeta{ID: "iqiyi", Name: "iQIYI (国际版)", Category: CategoryCNHK},
			checker: checkIqiyi,
		},
		{
			meta:    PlatformMeta{ID: "mytvsuper", Name: "myTV SUPER", Category: CategoryCNHK},
			checker: checkMyTvSuper,
		},
	}
}

func newResult(meta PlatformMeta, status, region, detail string, start time.Time) PlatformResult {
	return PlatformResult{
		PlatformID: meta.ID,
		Name:       meta.Name,
		Category:   meta.Category,
		Status:     status,
		Region:     region,
		Detail:     detail,
		LatencyMs:  max(1, time.Since(start).Milliseconds()),
		CheckedAt:  time.Now().UTC().Format(time.RFC3339),
	}
}

func doRequest(ctx context.Context, client *http.Client, method, targetURL string, followRedirects bool) (*http.Response, string, error) {
	reqCtx, cancel := context.WithTimeout(ctx, checkTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, method, targetURL, nil)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("User-Agent", browserUA)
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")

	c := client
	if !followRedirects {
		clone := *client
		clone.CheckRedirect = func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		}
		c = &clone
	}

	resp, err := c.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer func() { _ = resp.Body.Close() }()
	if method == http.MethodHead {
		return resp, "", nil
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, maxBodyBytes))
	return resp, string(raw), nil
}

func checkCFTrace(ctx context.Context, client *http.Client, meta PlatformMeta, domain string, unsupported map[string]bool) PlatformResult {
	start := time.Now()
	traceURL := strings.Replace(cfTraceTemplate, "%s", domain, 1)
	resp, body, err := doRequest(ctx, client, http.MethodGet, traceURL, true)
	if err != nil {
		return newResult(meta, StatusFailed, "", err.Error(), start)
	}
	if resp.StatusCode == 403 || resp.StatusCode == 503 || strings.EqualFold(resp.Header.Get("cf-mitigated"), "challenge") {
		return newResult(meta, StatusRestricted, "", "Cloudflare Challenge", start)
	}
	var ip, loc, colo string
	var warp bool
	for _, line := range strings.Split(body, "\n") {
		k, v, ok := strings.Cut(strings.TrimSpace(line), "=")
		if !ok {
			continue
		}
		switch k {
		case "ip":
			ip = v
		case "loc":
			loc = strings.ToUpper(v)
		case "colo":
			colo = strings.ToUpper(v)
		case "warp":
			warp = v != "off"
		}
	}
	if ip == "" {
		return newResult(meta, StatusRestricted, loc, "Blocked or challenge", start)
	}
	if unsupported != nil && loc != "" && unsupported[loc] {
		return newResult(meta, StatusUnsupported, loc, "Unsupported region", start)
	}
	detail := colo
	if warp {
		detail = strings.TrimSpace(detail + " (WARP)")
	}
	return newResult(meta, StatusUnlocked, loc, detail, start)
}

func isGoogleSorryURL(raw string) bool {
	lower := strings.ToLower(strings.TrimSpace(raw))
	return strings.Contains(lower, "sorry.google.com") ||
		strings.Contains(lower, "google.com/sorry") ||
		strings.HasPrefix(lower, "/sorry/") ||
		strings.Contains(lower, "/sorry/index")
}

func checkGemini(ctx context.Context, client *http.Client) PlatformResult {
	meta := PlatformMeta{ID: "gemini", Name: "Gemini", Category: CategoryAI}
	start := time.Now()
	geminiClient := *client
	geminiClient.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if req.URL != nil && isGoogleSorryURL(req.URL.String()) {
			return http.ErrUseLastResponse
		}
		if len(via) >= 10 {
			return http.ErrUseLastResponse
		}
		return nil
	}
	resp, body, err := doRequest(ctx, &geminiClient, http.MethodGet, urlGemini, true)
	if err != nil {
		if isGoogleSorryURL(err.Error()) {
			return newResult(meta, StatusRestricted, "", "Google captcha", start)
		}
		return newResult(meta, StatusFailed, "", err.Error(), start)
	}
	finalURL := ""
	if resp.Request != nil && resp.Request.URL != nil {
		finalURL = resp.Request.URL.String()
	}
	if resp.StatusCode == http.StatusTooManyRequests ||
		isGoogleSorryURL(finalURL) ||
		isGoogleSorryURL(resp.Header.Get("Location")) {
		return newResult(meta, StatusRestricted, "", "Google captcha", start)
	}

	rawRegion := ""
	if m := geminiRegRe.FindStringSubmatch(body); len(m) > 1 {
		rawRegion = m[1]
	} else if m := geminiAltRe.FindStringSubmatch(body); len(m) > 1 {
		rawRegion = m[1]
	}
	region := normalizeAlpha3Region(rawRegion)

	lower := strings.ToLower(body)
	unavailable := strings.Contains(finalURL, "unavailable") ||
		strings.Contains(lower, "not supported in your country") ||
		strings.Contains(lower, "isn't supported in your country") ||
		strings.Contains(lower, "not available in your country") ||
		strings.Contains(lower, "unavailable in your country") ||
		strings.Contains(lower, "not currently supported") ||
		strings.Contains(body, "不支持您所在的国家") ||
		strings.Contains(body, "不支持你所在的国家")

	if resp.StatusCode != 200 || unavailable || geminiUnsupported[rawRegion] || geminiUnsupported[region] {
		return newResult(meta, StatusUnsupported, region, "", start)
	}
	return newResult(meta, StatusUnlocked, region, "", start)
}

func checkNetflix(ctx context.Context, client *http.Client) PlatformResult {
	meta := PlatformMeta{ID: "netflix", Name: "Netflix", Category: CategoryStreaming}
	start := time.Now()

	// 先测非自制全局剧集（全部解锁）
	respFull, _, err := doRequest(ctx, client, http.MethodGet, urlNetflixFull, false)
	if err != nil {
		return newResult(meta, StatusFailed, "", err.Error(), start)
	}
	loc1 := respFull.Header.Get("Location")
	region := ""
	if m := netflixRegionRe.FindStringSubmatch(loc1); len(m) > 1 {
		region = strings.ToUpper(m[1])
	}
	if respFull.StatusCode == 200 || ((respFull.StatusCode == 301 || respFull.StatusCode == 302) && strings.Contains(loc1, "/title/")) {
		return newResult(meta, StatusUnlocked, region, "Full Library", start)
	}

	// 再测自制剧集（仅自制）
	respOrig, _, err := doRequest(ctx, client, http.MethodGet, urlNetflixOrig, false)
	if err != nil {
		return newResult(meta, StatusFailed, region, err.Error(), start)
	}
	loc2 := respOrig.Header.Get("Location")
	if region == "" {
		if m := netflixRegionRe.FindStringSubmatch(loc2); len(m) > 1 {
			region = strings.ToUpper(m[1])
		}
	}
	if respOrig.StatusCode == 200 || ((respOrig.StatusCode == 301 || respOrig.StatusCode == 302) && strings.Contains(loc2, "/title/")) {
		return newResult(meta, StatusOriginals, region, "Originals Only", start)
	}
	return newResult(meta, StatusRestricted, region, "", start)
}

func checkDisney(ctx context.Context, client *http.Client) PlatformResult {
	meta := PlatformMeta{ID: "disney", Name: "Disney+", Category: CategoryStreaming}
	start := time.Now()
	resp, _, err := doRequest(ctx, client, http.MethodHead, urlDisney, true)
	if err != nil {
		return newResult(meta, StatusFailed, "", err.Error(), start)
	}
	region := strings.ToUpper(resp.Header.Get("physical-location"))
	if region == "" {
		region = strings.ToUpper(resp.Header.Get("region"))
	}
	finalURL := ""
	if resp.Request != nil && resp.Request.URL != nil {
		finalURL = resp.Request.URL.String()
	}
	if resp.StatusCode == 200 && !strings.Contains(finalURL, "unavailable") {
		return newResult(meta, StatusUnlocked, region, "", start)
	}
	return newResult(meta, StatusUnsupported, region, "", start)
}

func checkYouTube(ctx context.Context, client *http.Client) PlatformResult {
	meta := PlatformMeta{ID: "youtube", Name: "YouTube Premium", Category: CategoryStreaming}
	start := time.Now()
	resp, body, err := doRequest(ctx, client, http.MethodGet, urlYouTube, true)
	if err != nil {
		return newResult(meta, StatusFailed, "", err.Error(), start)
	}
	finalURL := ""
	if resp.Request != nil && resp.Request.URL != nil {
		finalURL = resp.Request.URL.String()
	}
	if strings.Contains(finalURL, "sorry.google.com") {
		return newResult(meta, StatusRestricted, "", "Google captcha", start)
	}
	region := ""
	if m := ytGlRe.FindStringSubmatch(body); len(m) > 1 {
		region = m[1]
	} else if m := ytCountryRe.FindStringSubmatch(body); len(m) > 1 {
		region = m[1]
	} else if m := ytReqDomainRe.FindStringSubmatch(body); len(m) > 1 {
		region = strings.ToUpper(m[1])
	}
	if resp.StatusCode != 200 {
		return newResult(meta, StatusRestricted, region, "", start)
	}
	if strings.Contains(body, "Premium is not available in your country") || strings.Contains(body, "unavailable in your country") {
		return newResult(meta, StatusUnsupported, region, "", start)
	}
	return newResult(meta, StatusUnlocked, region, "", start)
}

func checkSpotify(ctx context.Context, client *http.Client) PlatformResult {
	meta := PlatformMeta{ID: "spotify", Name: "Spotify", Category: CategoryStreaming}
	start := time.Now()
	resp, body, err := doRequest(ctx, client, http.MethodGet, urlSpotify, true)
	if err != nil {
		return newResult(meta, StatusFailed, "", err.Error(), start)
	}
	finalURL := ""
	if resp.Request != nil && resp.Request.URL != nil {
		finalURL = resp.Request.URL.String()
	}
	region := ""
	if m := spotifyPathRe.FindStringSubmatch(finalURL); len(m) > 1 {
		region = strings.ToUpper(m[1])
	} else if m := spotifyGeoRe.FindStringSubmatch(body); len(m) > 1 {
		region = m[1]
	}
	if strings.Contains(finalURL, "why-not-available") || resp.StatusCode == 403 || resp.StatusCode == 429 {
		return newResult(meta, StatusUnsupported, region, "", start)
	}
	if resp.StatusCode < 400 {
		return newResult(meta, StatusUnlocked, region, "", start)
	}
	return newResult(meta, StatusRestricted, region, "", start)
}

func checkTikTok(ctx context.Context, client *http.Client) PlatformResult {
	meta := PlatformMeta{ID: "tiktok", Name: "TikTok", Category: CategoryStreaming}
	start := time.Now()
	resp, _, err := doRequest(ctx, client, http.MethodHead, urlTikTok1, true)
	if err != nil || resp.StatusCode != 200 {
		resp2, _, err2 := doRequest(ctx, client, http.MethodHead, urlTikTok2, true)
		if err2 != nil {
			if err != nil {
				return newResult(meta, StatusFailed, "", err.Error(), start)
			}
			return newResult(meta, StatusFailed, "", err2.Error(), start)
		}
		resp = resp2
	}
	region := ""
	if m := tiktokViaRe.FindStringSubmatch(resp.Header.Get("via")); len(m) > 1 {
		region = strings.ToUpper(m[1])
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 400 {
		return newResult(meta, StatusUnlocked, region, "", start)
	}
	return newResult(meta, StatusRestricted, region, "", start)
}

func checkTelegram(ctx context.Context, client *http.Client) PlatformResult {
	meta := PlatformMeta{ID: "telegram", Name: "Telegram", Category: CategoryService}
	start := time.Now()
	resp, _, err := doRequest(ctx, client, http.MethodGet, urlTelegram, false)
	if err == nil && resp.StatusCode > 0 {
		return newResult(meta, StatusUnlocked, "SG", "DC5", start)
	}
	resp2, _, err2 := doRequest(ctx, client, http.MethodHead, urlTelegramAlt, true)
	if err2 == nil && resp2.StatusCode > 0 {
		return newResult(meta, StatusUnlocked, "", "API", start)
	}
	if err != nil {
		return newResult(meta, StatusFailed, "", err.Error(), start)
	}
	return newResult(meta, StatusFailed, "", err2.Error(), start)
}

func checkSteam(ctx context.Context, client *http.Client) PlatformResult {
	meta := PlatformMeta{ID: "steam", Name: "Steam", Category: CategoryService}
	start := time.Now()
	resp, body, err := doRequest(ctx, client, http.MethodGet, urlSteam, true)
	if err != nil {
		return newResult(meta, StatusFailed, "", err.Error(), start)
	}
	region := ""
	if m := steamCcRe.FindStringSubmatch(body); len(m) > 1 {
		region = m[1]
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 400 {
		return newResult(meta, StatusUnlocked, region, "", start)
	}
	return newResult(meta, StatusRestricted, region, "", start)
}

func checkSimpleHTTP(ctx context.Context, client *http.Client, meta PlatformMeta, targetURL string) PlatformResult {
	start := time.Now()
	resp, _, err := doRequest(ctx, client, http.MethodHead, targetURL, true)
	if err != nil {
		// 部分站点禁止 HEAD，回退 GET
		resp2, _, err2 := doRequest(ctx, client, http.MethodGet, targetURL, true)
		if err2 != nil {
			return newResult(meta, StatusFailed, "", err2.Error(), start)
		}
		resp = resp2
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 400 {
		return newResult(meta, StatusUnlocked, "", "", start)
	}
	if resp.StatusCode == 403 || resp.StatusCode == 429 || resp.StatusCode == 451 {
		return newResult(meta, StatusRestricted, "", http.StatusText(resp.StatusCode), start)
	}
	return newResult(meta, StatusFailed, "", http.StatusText(resp.StatusCode), start)
}

func checkBilibili(ctx context.Context, client *http.Client) PlatformResult {
	meta := PlatformMeta{ID: "bilibili", Name: "Bilibili", Category: CategoryCNHK}
	start := time.Now()
	region := ""

	if respZone, bodyZone, err := doRequest(ctx, client, http.MethodGet, urlBilibiliZone, true); err == nil && respZone.StatusCode == 200 {
		var z struct {
			Code int `json:"code"`
			Data struct {
				CountryCode any    `json:"country_code"`
				Country     string `json:"country"`
			} `json:"data"`
		}
		if json.Unmarshal([]byte(bodyZone), &z) == nil && z.Code == 0 {
			cStr := z.Data.Country
			switch {
			case strings.Contains(cStr, "中国") && !strings.Contains(cStr, "台湾") && !strings.Contains(cStr, "香港") && !strings.Contains(cStr, "澳门"):
				region = "CN"
			case strings.Contains(cStr, "台湾") || strings.Contains(cStr, "台灣"):
				region = "TW"
			case strings.Contains(cStr, "香港"):
				region = "HK"
			case strings.Contains(cStr, "澳门"):
				region = "MO"
			}
		}
	}

	respPlay, bodyPlay, err := doRequest(ctx, client, http.MethodGet, urlBilibiliPlay, true)
	if err != nil {
		return newResult(meta, StatusFailed, region, err.Error(), start)
	}
	var play struct {
		Code int `json:"code"`
	}
	if json.Unmarshal([]byte(bodyPlay), &play) == nil && play.Code == 0 {
		if region == "" {
			region = "CN"
		}
		return newResult(meta, StatusUnlocked, region, "Mainland", start)
	}

	_, bodyTW, errTW := doRequest(ctx, client, http.MethodGet, urlBilibiliTW, true)
	if errTW == nil {
		var tw struct {
			Code int `json:"code"`
		}
		if json.Unmarshal([]byte(bodyTW), &tw) == nil && tw.Code == 0 {
			if region == "" {
				region = "TW"
			}
			return newResult(meta, StatusUnlocked, region, "HK/MO/TW", start)
		}
	}

	if respPlay.StatusCode == 200 {
		return newResult(meta, StatusOriginals, region, "Limited", start)
	}
	return newResult(meta, StatusUnsupported, region, "", start)
}

func checkIqiyi(ctx context.Context, client *http.Client) PlatformResult {
	meta := PlatformMeta{ID: "iqiyi", Name: "iQIYI (国际版)", Category: CategoryCNHK}
	start := time.Now()
	resp, _, err := doRequest(ctx, client, http.MethodHead, urlIqiyi, true)
	if err != nil {
		return newResult(meta, StatusFailed, "", err.Error(), start)
	}
	cookies := strings.Join(resp.Header.Values("set-cookie"), "; ")
	customIP := resp.Header.Get("x-custom-client-ip")
	region := ""
	if m := iqModRe.FindStringSubmatch(cookies + " " + customIP); len(m) > 1 {
		region = strings.ToUpper(m[1])
	}
	if resp.StatusCode == 200 {
		return newResult(meta, StatusUnlocked, region, "", start)
	}
	return newResult(meta, StatusUnsupported, region, "", start)
}

func checkMyTvSuper(ctx context.Context, client *http.Client) PlatformResult {
	meta := PlatformMeta{ID: "mytvsuper", Name: "myTV SUPER", Category: CategoryCNHK}
	start := time.Now()
	resp, body, err := doRequest(ctx, client, http.MethodGet, urlMyTvSuper, true)
	if err != nil {
		return newResult(meta, StatusFailed, "", err.Error(), start)
	}
	var payload struct {
		SupportedCountry bool   `json:"supported_country"`
		CountryCode      string `json:"country_code"`
	}
	if resp.StatusCode == 200 && json.Unmarshal([]byte(body), &payload) == nil {
		region := strings.ToUpper(payload.CountryCode)
		if payload.SupportedCountry {
			return newResult(meta, StatusUnlocked, region, "", start)
		}
		return newResult(meta, StatusUnsupported, region, "", start)
	}
	return newResult(meta, StatusUnsupported, "", "", start)
}

func normalizeAlpha3Region(code string) string {
	switch strings.ToUpper(code) {
	case "USA":
		return "US"
	case "GBR":
		return "GB"
	case "JPN":
		return "JP"
	case "KOR":
		return "KR"
	case "SGP":
		return "SG"
	case "TWN":
		return "TW"
	case "HKG":
		return "HK"
	case "CHN":
		return "CN"
	case "DEU":
		return "DE"
	case "FRA":
		return "FR"
	case "CAN":
		return "CA"
	case "AUS":
		return "AU"
	default:
		return strings.ToUpper(code)
	}
}
