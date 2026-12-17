package iprisk

import (
	"errors"
	"html"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var (
	commentRe   = regexp.MustCompile(`(?s)<!--.*?-->`)
	scoreRe     = regexp.MustCompile(`Fraud Score:\s*(\d+)`)
	jsonScoreRe = regexp.MustCompile(`"score"\s*:\s*"(\d+)"`)
	jsonRiskRe  = regexp.MustCompile(`"risk"\s*:\s*"([^"]+)"`)
	panelRiskRe = regexp.MustCompile(`class="panel_title[^"]*"[^>]*>([^<]+)<`)
	rowRe       = regexp.MustCompile(`(?s)<th\s+class="title[^"]*"[^>]*>(.*?)</th>|<th>(.*?)</th>\s*<td[^>]*>(.*?)</td>`)
	panelBodyRe = regexp.MustCompile(`(?s)<div class="panel_body">(.*?)</div>`)
	deviceRe    = regexp.MustCompile(`is operating an? ([A-Za-z ]+?), which could be proxying`)
	tagRe       = regexp.MustCompile(`<[^>]+>`)
	spaceRe     = regexp.MustCompile(`\s+`)
)

func cleanHTMLText(raw string) string {
	stripped := tagRe.ReplaceAllString(raw, " ")
	unescaped := html.UnescapeString(stripped)
	return strings.TrimSpace(spaceRe.ReplaceAllString(unescaped, " "))
}

func mapRiskLevel(riskText string, score int) string {
	lower := strings.ToLower(riskText)
	switch {
	case strings.Contains(lower, "very high"):
		return LevelVeryHigh
	case strings.Contains(lower, "high"):
		return LevelHigh
	case strings.Contains(lower, "medium"):
		return LevelMedium
	case strings.Contains(lower, "low"):
		return LevelLow
	}
	switch {
	case score >= 90:
		return LevelVeryHigh
	case score >= 60:
		return LevelHigh
	case score >= 30:
		return LevelMedium
	default:
		return LevelLow
	}
}

// ParseScamalyticsHTML 从 Scamalytics 页面源码中提取风险分数、等级与网络类型标记。
func ParseScamalyticsHTML(ip, rawHTML string) (*RiskInfo, error) {
	body := commentRe.ReplaceAllString(rawHTML, "")

	scoreStr := ""
	if m := scoreRe.FindStringSubmatch(body); len(m) > 1 {
		scoreStr = m[1]
	} else if m := jsonScoreRe.FindStringSubmatch(body); len(m) > 1 {
		scoreStr = m[1]
	}
	if scoreStr == "" {
		return nil, errors.New("scamalytics score not found in response")
	}
	score, err := strconv.Atoi(scoreStr)
	if err != nil {
		return nil, err
	}
	if score < 0 {
		score = 0
	} else if score > 100 {
		score = 100
	}

	riskText := ""
	if m := jsonRiskRe.FindStringSubmatch(body); len(m) > 1 {
		riskText = strings.TrimSpace(m[1])
	} else if m := panelRiskRe.FindStringSubmatch(body); len(m) > 1 {
		riskText = cleanHTMLText(m[1])
	}

	infoMap := map[string]string{}
	var isProxy, isVPN, isDatacenter, isTor bool

	section := ""
	for _, m := range rowRe.FindAllStringSubmatch(body, -1) {
		if m[1] != "" {
			section = strings.ToLower(cleanHTMLText(m[1]))
			continue
		}
		name := cleanHTMLText(m[2])
		val := cleanHTMLText(m[3])
		if name == "" || val == "" {
			continue
		}
		lowerName := strings.ToLower(name)
		lowerVal := strings.ToLower(val)
		hit := lowerVal == "yes"

		switch section {
		case "datacenter":
			if hit {
				isDatacenter = true
			}
		case "proxies":
			if hit {
				switch {
				case strings.Contains(lowerName, "vpn"):
					isVPN = true
				case strings.Contains(lowerName, "tor"):
					isTor = true
				case strings.Contains(lowerName, "server"):
					isDatacenter = true
				default:
					isProxy = true
				}
			}
		case "residential proxy":
			if lowerName == "residential proxy" && hit {
				isProxy = true
			}
		default:
			if lowerVal != "n/a" {
				if _, exists := infoMap[name]; !exists {
					infoMap[name] = val
				}
			}
		}
	}

	if panelMatch := panelBodyRe.FindStringSubmatch(body); len(panelMatch) > 1 {
		panelText := strings.ToLower(cleanHTMLText(panelMatch[1]))
		if strings.Contains(panelText, "it is a commercial server") {
			isDatacenter = true
		}
		if dm := deviceRe.FindStringSubmatch(panelText); len(dm) > 1 {
			switch strings.TrimSpace(dm[1]) {
			case "anonymising vpn", "anonymizing vpn":
				isVPN = true
			case "tor exit node":
				isTor = true
			case "public proxy", "web proxy":
				isProxy = true
			}
		}
	}

	asn := infoMap["ASN"]
	if asn != "" && !strings.HasPrefix(strings.ToUpper(asn), "AS") {
		asn = "AS" + asn
	}

	level := mapRiskLevel(riskText, score)
	if riskText == "" {
		riskText = level
	}

	return &RiskInfo{
		IP:           ip,
		Score:        score,
		Level:        level,
		RiskText:     riskText,
		IsProxy:      isProxy,
		IsVPN:        isVPN,
		IsDatacenter: isDatacenter,
		IsTor:        isTor,
		Hostname:     infoMap["Hostname"],
		ASN:          asn,
		ISP:          infoMap["ISP Name"],
		Organization: infoMap["Organization Name"],
		Source:       "scamalytics",
		CheckedAt:    time.Now().UTC().Format(time.RFC3339),
	}, nil
}
