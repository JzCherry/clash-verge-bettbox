//go:build windows

package icons

import (
	"bytes"
	"debug/pe"
	"encoding/binary"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
)

const (
	rtIcon      = 3
	rtGroupIcon = 14
)

func resolvePlatformExecutable(procName string) string {
	sysRoot := os.Getenv("SystemRoot")
	if sysRoot == "" {
		sysRoot = `C:\Windows`
	}
	candidates := []string{procName}
	if !strings.HasSuffix(strings.ToLower(procName), ".exe") {
		candidates = append(candidates, procName+".exe")
	}
	dirs := []string{
		filepath.Join(sysRoot, "System32"),
		filepath.Join(sysRoot, "SysWOW64"),
		sysRoot,
	}
	for _, d := range dirs {
		for _, name := range candidates {
			full := filepath.Join(d, name)
			if info, err := os.Stat(full); err == nil && !info.IsDir() {
				return full
			}
		}
	}
	return ""
}

// extractProcessIconPNG 通过纯 Go 解析 PE 资源段提取 Windows 可执行文件图标并输出 PNG，
// 不调用 user32/gdi32 GetDC/GetDIBits 等易触发杀软启发式误报的 Win32 API。
func extractProcessIconPNG(exePath string) ([]byte, bool) {
	f, err := pe.Open(exePath)
	if err != nil {
		return nil, false
	}
	defer func() { _ = f.Close() }()

	rsrcSec, rsrcRVA := findResourceSection(f)
	if rsrcSec == nil {
		return nil, false
	}
	rsrcData, err := rsrcSec.Data()
	if err != nil || len(rsrcData) < 16 {
		return nil, false
	}
	rsrcBaseOffset := uint32(0)
	if rsrcRVA >= rsrcSec.VirtualAddress {
		rsrcBaseOffset = rsrcRVA - rsrcSec.VirtualAddress
	}

	readDataEntry := func(dataEntryOffset uint32) ([]byte, bool) {
		absOff := rsrcBaseOffset + dataEntryOffset
		if uint64(absOff)+16 > uint64(len(rsrcData)) {
			return nil, false
		}
		dataRVA := binary.LittleEndian.Uint32(rsrcData[absOff : absOff+4])
		dataSize := binary.LittleEndian.Uint32(rsrcData[absOff+4 : absOff+8])
		if dataSize == 0 || dataSize > 8*1024*1024 {
			return nil, false
		}
		if dataRVA >= rsrcSec.VirtualAddress {
			off := dataRVA - rsrcSec.VirtualAddress
			if uint64(off)+uint64(dataSize) <= uint64(len(rsrcData)) {
				return rsrcData[off : off+dataSize], true
			}
		}
		// 若数据位于其他节，按 RVA 跨节定位
		for _, sec := range f.Sections {
			if dataRVA >= sec.VirtualAddress && dataRVA < sec.VirtualAddress+sec.VirtualSize {
				secData, secErr := sec.Data()
				if secErr != nil {
					return nil, false
				}
				off := dataRVA - sec.VirtualAddress
				if uint64(off)+uint64(dataSize) <= uint64(len(secData)) {
					return secData[off : off+dataSize], true
				}
			}
		}
		return nil, false
	}

	typeEntries := parseDirEntries(rsrcData, rsrcBaseOffset, 0)
	var groupIconDirOff uint32
	var hasGroupIcon bool
	var iconDirOff uint32
	var hasIcon bool
	for _, ent := range typeEntries {
		if !ent.isDir || ent.isName {
			continue
		}
		switch ent.id {
		case rtGroupIcon:
			groupIconDirOff = ent.offset
			hasGroupIcon = true
		case rtIcon:
			iconDirOff = ent.offset
			hasIcon = true
		}
	}
	if !hasIcon {
		return nil, false
	}

	// 收集全部 RT_ICON 数据（按图标 ID 映射）
	iconsByID := map[uint16][]byte{}
	var firstRawIcon []byte
	for _, nameEnt := range parseDirEntries(rsrcData, rsrcBaseOffset, iconDirOff) {
		if !nameEnt.isDir {
			continue
		}
		langEntries := parseDirEntries(rsrcData, rsrcBaseOffset, nameEnt.offset)
		for _, langEnt := range langEntries {
			if langEnt.isDir {
				continue
			}
			if raw, ok := readDataEntry(langEnt.offset); ok && len(raw) > 0 {
				if firstRawIcon == nil {
					firstRawIcon = raw
				}
				if !nameEnt.isName && nameEnt.id <= 0xFFFF {
					iconsByID[uint16(nameEnt.id)] = raw
				}
				break
			}
		}
	}
	if len(iconsByID) == 0 && len(firstRawIcon) == 0 {
		return nil, false
	}

	// 优先从第一个 RT_GROUP_ICON 选出最接近 64px 且色深最高的图标条目
	var selectedRaw []byte
	if hasGroupIcon {
		groupEntries := parseDirEntries(rsrcData, rsrcBaseOffset, groupIconDirOff)
		for _, gEnt := range groupEntries {
			if !gEnt.isDir {
				continue
			}
			langEntries := parseDirEntries(rsrcData, rsrcBaseOffset, gEnt.offset)
			for _, langEnt := range langEntries {
				if langEnt.isDir {
					continue
				}
				rawGroup, ok := readDataEntry(langEnt.offset)
				if !ok || len(rawGroup) < 6 {
					continue
				}
				if bestID, okBest := pickBestGroupIconID(rawGroup); okBest {
					if data, exists := iconsByID[bestID]; exists {
						selectedRaw = data
						break
					}
				}
			}
			if len(selectedRaw) > 0 {
				break
			}
		}
	}
	if len(selectedRaw) == 0 {
		selectedRaw = firstRawIcon
	}
	if len(selectedRaw) == 0 {
		return nil, false
	}

	return iconResourceToPNG(selectedRaw)
}

func findResourceSection(f *pe.File) (*pe.Section, uint32) {
	var rsrcRVA uint32
	switch oh := f.OptionalHeader.(type) {
	case *pe.OptionalHeader32:
		if len(oh.DataDirectory) > pe.IMAGE_DIRECTORY_ENTRY_RESOURCE {
			rsrcRVA = oh.DataDirectory[pe.IMAGE_DIRECTORY_ENTRY_RESOURCE].VirtualAddress
		}
	case *pe.OptionalHeader64:
		if len(oh.DataDirectory) > pe.IMAGE_DIRECTORY_ENTRY_RESOURCE {
			rsrcRVA = oh.DataDirectory[pe.IMAGE_DIRECTORY_ENTRY_RESOURCE].VirtualAddress
		}
	}
	if rsrcRVA != 0 {
		for _, sec := range f.Sections {
			if rsrcRVA >= sec.VirtualAddress && rsrcRVA < sec.VirtualAddress+max(sec.VirtualSize, sec.Size) {
				return sec, rsrcRVA
			}
		}
	}
	if sec := f.Section(".rsrc"); sec != nil {
		return sec, sec.VirtualAddress
	}
	return nil, 0
}

type rsrcDirEntry struct {
	id     uint32
	isName bool
	isDir  bool
	offset uint32
}

func parseDirEntries(rsrcData []byte, baseOff, dirOff uint32) []rsrcDirEntry {
	abs := uint64(baseOff) + uint64(dirOff)
	if abs+16 > uint64(len(rsrcData)) {
		return nil
	}
	numNamed := int(binary.LittleEndian.Uint16(rsrcData[abs+12 : abs+14]))
	numID := int(binary.LittleEndian.Uint16(rsrcData[abs+14 : abs+16]))
	total := numNamed + numID
	if total <= 0 || total > 4096 {
		return nil
	}
	entries := make([]rsrcDirEntry, 0, total)
	pos := abs + 16
	for i := 0; i < total; i++ {
		if pos+8 > uint64(len(rsrcData)) {
			break
		}
		nameOrID := binary.LittleEndian.Uint32(rsrcData[pos : pos+4])
		offToData := binary.LittleEndian.Uint32(rsrcData[pos+4 : pos+8])
		entries = append(entries, rsrcDirEntry{
			id:     nameOrID & 0x7FFFFFFF,
			isName: (nameOrID & 0x80000000) != 0,
			isDir:  (offToData & 0x80000000) != 0,
			offset: offToData & 0x7FFFFFFF,
		})
		pos += 8
	}
	return entries
}

func pickBestGroupIconID(groupData []byte) (uint16, bool) {
	if len(groupData) < 6 {
		return 0, false
	}
	iconType := binary.LittleEndian.Uint16(groupData[2:4])
	count := int(binary.LittleEndian.Uint16(groupData[4:6]))
	if iconType != 1 || count <= 0 {
		return 0, false
	}

	bestScore := -1
	var bestID uint16
	found := false

	for i := 0; i < count; i++ {
		off := 6 + i*14
		if off+14 > len(groupData) {
			break
		}
		w := int(groupData[off])
		h := int(groupData[off+1])
		if w == 0 {
			w = 256
		}
		if h == 0 {
			h = 256
		}
		bitCount := int(binary.LittleEndian.Uint16(groupData[off+6 : off+8]))
		if bitCount == 0 {
			bitCount = 32
		}
		nID := binary.LittleEndian.Uint16(groupData[off+12 : off+14])

		// 偏好 48~128px（最接近 64px）且 32 位色深的图标，其次 256px，再次较小尺寸
		sizeScore := 0
		switch {
		case w >= 48 && w <= 128:
			diff := w - 64
			if diff < 0 {
				diff = -diff
			}
			sizeScore = 1000 - diff
		case w > 128:
			sizeScore = 800
		default:
			sizeScore = w * 10
		}
		score := sizeScore*100 + bitCount
		if !found || score > bestScore {
			bestScore = score
			bestID = nID
			found = true
		}
	}
	return bestID, found
}

func iconResourceToPNG(raw []byte) ([]byte, bool) {
	// 现代 Windows EXE 图标（尤其是 64/128/256px）常直接内嵌完整 PNG
	if len(raw) >= 8 && bytes.Equal(raw[:8], []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}) {
		if _, err := png.DecodeConfig(bytes.NewReader(raw)); err == nil {
			out := make([]byte, len(raw))
			copy(out, raw)
			return out, true
		}
	}
	return decodeDIBIconToPNG(raw)
}

func decodeDIBIconToPNG(raw []byte) ([]byte, bool) {
	if len(raw) < 40 {
		return nil, false
	}
	headerSize := int(binary.LittleEndian.Uint32(raw[0:4]))
	if headerSize < 40 || headerSize > len(raw) {
		return nil, false
	}
	width := int(int32(binary.LittleEndian.Uint32(raw[4:8])))
	fullHeight := int(int32(binary.LittleEndian.Uint32(raw[8:12])))
	bitCount := int(binary.LittleEndian.Uint16(raw[14:16]))
	compression := binary.LittleEndian.Uint32(raw[16:20])
	clrUsed := int(binary.LittleEndian.Uint32(raw[32:36]))

	// 仅支持未压缩 BI_RGB (0) 或 BI_BITFIELDS (3)
	if compression != 0 && compression != 3 {
		return nil, false
	}

	topDown := false
	if fullHeight < 0 {
		topDown = true
		fullHeight = -fullHeight
	}
	height := fullHeight / 2
	if width <= 0 || height <= 0 || width > 512 || height > 512 {
		return nil, false
	}

	paletteColors := 0
	if bitCount <= 8 {
		if clrUsed > 0 {
			paletteColors = clrUsed
		} else {
			paletteColors = 1 << uint(bitCount)
		}
	}
	paletteOff := headerSize
	pixelOff := paletteOff + paletteColors*4
	if pixelOff > len(raw) {
		return nil, false
	}

	xorStride := ((width*bitCount + 31) / 32) * 4
	xorSize := xorStride * height
	if pixelOff+xorSize > len(raw) {
		return nil, false
	}
	xorData := raw[pixelOff : pixelOff+xorSize]

	andOff := pixelOff + xorSize
	andStride := ((width + 31) / 32) * 4
	var andData []byte
	if andOff+andStride*height <= len(raw) {
		andData = raw[andOff : andOff+andStride*height]
	}

	img := image.NewNRGBA(image.Rect(0, 0, width, height))
	hasAlpha := false
	if bitCount == 32 {
		for y := 0; y < height; y++ {
			row := xorData[y*xorStride:]
			for x := 0; x < width; x++ {
				if row[x*4+3] != 0 {
					hasAlpha = true
					break
				}
			}
			if hasAlpha {
				break
			}
		}
	}

	isMasked := func(srcY, x int) bool {
		if len(andData) == 0 {
			return false
		}
		b := andData[srcY*andStride+x/8]
		return (b & (0x80 >> uint(x%8))) != 0
	}

	for y := 0; y < height; y++ {
		srcY := height - 1 - y
		if topDown {
			srcY = y
		}
		row := xorData[srcY*xorStride:]
		for x := 0; x < width; x++ {
			var r, g, b, a uint8
			switch bitCount {
			case 32:
				b = row[x*4]
				g = row[x*4+1]
				r = row[x*4+2]
				a = row[x*4+3]
				if !hasAlpha {
					if isMasked(srcY, x) {
						a = 0
					} else {
						a = 255
					}
				}
			case 24:
				b = row[x*3]
				g = row[x*3+1]
				r = row[x*3+2]
				if isMasked(srcY, x) {
					a = 0
				} else {
					a = 255
				}
			case 8, 4, 1:
				var idx int
				switch bitCount {
				case 8:
					idx = int(row[x])
				case 4:
					if x%2 == 0 {
						idx = int(row[x/2] >> 4)
					} else {
						idx = int(row[x/2] & 0x0F)
					}
				case 1:
					idx = int((row[x/8] >> uint(7-(x%8))) & 1)
				}
				if idx >= 0 && idx < paletteColors {
					pOff := paletteOff + idx*4
					b = raw[pOff]
					g = raw[pOff+1]
					r = raw[pOff+2]
				}
				if isMasked(srcY, x) {
					a = 0
				} else {
					a = 255
				}
			default:
				return nil, false
			}
			outIdx := img.PixOffset(x, y)
			img.Pix[outIdx] = r
			img.Pix[outIdx+1] = g
			img.Pix[outIdx+2] = b
			img.Pix[outIdx+3] = a
		}
	}

	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil, false
	}
	return buf.Bytes(), true
}
