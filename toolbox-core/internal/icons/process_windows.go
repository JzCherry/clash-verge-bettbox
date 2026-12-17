//go:build windows

package icons

import (
	"bytes"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

var (
	user32  = syscall.NewLazyDLL("user32.dll")
	shell32 = syscall.NewLazyDLL("shell32.dll")
	gdi32   = syscall.NewLazyDLL("gdi32.dll")

	procPrivateExtractIconsW = user32.NewProc("PrivateExtractIconsW")
	procGetIconInfo          = user32.NewProc("GetIconInfo")
	procGetDC                = user32.NewProc("GetDC")
	procReleaseDC            = user32.NewProc("ReleaseDC")
	procDestroyIcon          = user32.NewProc("DestroyIcon")
	procSHGetFileInfoW       = shell32.NewProc("SHGetFileInfoW")
	procGetObjectW           = gdi32.NewProc("GetObjectW")
	procGetDIBits            = gdi32.NewProc("GetDIBits")
	procDeleteObject         = gdi32.NewProc("DeleteObject")
)

const (
	shgfiIcon      = 0x000000100
	shgfiLargeIcon = 0x000000000
	biRGB          = 0
	dibRGBColors   = 0
)

type winIconInfo struct {
	fIcon    int32
	xHotspot uint32
	yHotspot uint32
	hbmMask  uintptr
	hbmColor uintptr
}

type winBitmap struct {
	bmType       int32
	bmWidth      int32
	bmHeight     int32
	bmWidthBytes int32
	bmPlanes     uint16
	bmBitsPixel  uint16
	bmBits       uintptr
}

type winBitmapInfoHeader struct {
	biSize          uint32
	biWidth         int32
	biHeight        int32
	biPlanes        uint16
	biBitCount      uint16
	biCompression   uint32
	biSizeImage     uint32
	biXPelsPerMeter int32
	biYPelsPerMeter int32
	biClrUsed       uint32
	biClrImportant  uint32
}

type winBitmapInfo struct {
	bmiHeader winBitmapInfoHeader
	bmiColors [1]uint32
}

type winSHFileInfoW struct {
	hIcon         uintptr
	iIcon         int32
	dwAttributes  uint32
	szDisplayName [260]uint16
	szTypeName    [80]uint16
}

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

func extractProcessIconPNG(exePath string) ([]byte, bool) {
	pathPtr, err := syscall.UTF16PtrFromString(exePath)
	if err != nil {
		return nil, false
	}

	var hIcon uintptr
	ret, _, _ := procPrivateExtractIconsW.Call(
		uintptr(unsafe.Pointer(pathPtr)),
		0,
		64,
		64,
		uintptr(unsafe.Pointer(&hIcon)),
		0,
		1,
		0,
	)
	if ret == 0 || ret == 0xFFFFFFFF || hIcon == 0 {
		var shfi winSHFileInfoW
		res, _, _ := procSHGetFileInfoW.Call(
			uintptr(unsafe.Pointer(pathPtr)),
			0,
			uintptr(unsafe.Pointer(&shfi)),
			unsafe.Sizeof(shfi),
			shgfiIcon|shgfiLargeIcon,
		)
		if res == 0 || shfi.hIcon == 0 {
			return nil, false
		}
		hIcon = shfi.hIcon
	}
	defer func() {
		_, _, _ = procDestroyIcon.Call(hIcon)
	}()

	var iconInfo winIconInfo
	ok, _, _ := procGetIconInfo.Call(hIcon, uintptr(unsafe.Pointer(&iconInfo)))
	if ok == 0 {
		return nil, false
	}
	if iconInfo.hbmMask != 0 {
		defer func() { _, _, _ = procDeleteObject.Call(iconInfo.hbmMask) }()
	}
	if iconInfo.hbmColor != 0 {
		defer func() { _, _, _ = procDeleteObject.Call(iconInfo.hbmColor) }()
	}
	if iconInfo.hbmColor == 0 {
		return nil, false
	}

	var bmp winBitmap
	if r, _, _ := procGetObjectW.Call(iconInfo.hbmColor, unsafe.Sizeof(bmp), uintptr(unsafe.Pointer(&bmp))); r == 0 {
		return nil, false
	}
	width := int(bmp.bmWidth)
	height := int(bmp.bmHeight)
	if width <= 0 || height <= 0 || width > 512 || height > 512 {
		return nil, false
	}

	hdc, _, _ := procGetDC.Call(0)
	if hdc == 0 {
		return nil, false
	}
	defer func() {
		_, _, _ = procReleaseDC.Call(0, hdc)
	}()

	pixels, okRead := readBitmapBGRA(hdc, iconInfo.hbmColor, width, height)
	if !okRead {
		return nil, false
	}

	hasAlpha := false
	for i := 3; i < len(pixels); i += 4 {
		if pixels[i] != 0 {
			hasAlpha = true
			break
		}
	}

	var maskPixels []byte
	if !hasAlpha && iconInfo.hbmMask != 0 {
		maskPixels, _ = readBitmapBGRA(hdc, iconInfo.hbmMask, width, height)
	}

	img := image.NewNRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			idx := (y*width + x) * 4
			b := pixels[idx]
			g := pixels[idx+1]
			r := pixels[idx+2]
			a := pixels[idx+3]
			if !hasAlpha {
				if len(maskPixels) == len(pixels) && (maskPixels[idx] != 0 || maskPixels[idx+1] != 0 || maskPixels[idx+2] != 0) {
					a = 0
				} else {
					a = 255
				}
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

func readBitmapBGRA(hdc, hBitmap uintptr, width, height int) ([]byte, bool) {
	var bmi winBitmapInfo
	bmi.bmiHeader = winBitmapInfoHeader{
		biSize:        uint32(unsafe.Sizeof(bmi.bmiHeader)),
		biWidth:       int32(width),
		biHeight:      -int32(height), // top-down DIB
		biPlanes:      1,
		biBitCount:    32,
		biCompression: biRGB,
	}
	buf := make([]byte, width*height*4)
	lines, _, _ := procGetDIBits.Call(
		hdc,
		hBitmap,
		0,
		uintptr(height),
		uintptr(unsafe.Pointer(&buf[0])),
		uintptr(unsafe.Pointer(&bmi)),
		dibRGBColors,
	)
	if lines == 0 {
		return nil, false
	}
	return buf, true
}
