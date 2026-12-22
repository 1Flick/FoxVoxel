#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <commctrl.h>

// Keep the real NSIS controls, keyboard actions, accessibility and localized captions.
static LRESULT CALLBACK DrawButton(HWND button, UINT msg, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR) {
    if (msg == WM_NCDESTROY)
        RemoveWindowSubclass(button, DrawButton, id);
    if (msg != WM_PAINT && msg != WM_PRINTCLIENT)
        return DefSubclassProc(button,msg,wp,lp);
    PAINTSTRUCT ps = {};
    HDC dc = msg == WM_PAINT ? BeginPaint(button,&ps) : reinterpret_cast<HDC>(wp);
    if (!dc) return 0;
    int saved = SaveDC(dc);
    RECT r; GetClientRect(button,&r);
    const bool enabled = IsWindowEnabled(button) != FALSE;
    const LRESULT state = SendMessage(button,BM_GETSTATE,0,0);
    const COLORREF navy = RGB(8,15,41);
    COLORREF fill = (state & BST_PUSHED) ? RGB(235,108,47) :
                    (state & BST_HOT) ? RGB(255,177,116) : RGB(255,139,74);
    if (!enabled) fill = RGB(73,77,99);
    HBRUSH brush = static_cast<HBRUSH>(GetStockObject(DC_BRUSH));
    SetDCBrushColor(dc,navy);
    FillRect(dc,&r,brush);
    SelectObject(dc,brush);
    SelectObject(dc,GetStockObject(NULL_PEN));
    SetDCBrushColor(dc,fill);
    RoundRect(dc,0,0,r.right+1,r.bottom+1,7,7);
    HFONT font = reinterpret_cast<HFONT>(SendMessage(button,WM_GETFONT,0,0));
    if (font) SelectObject(dc,font);
    SetTextColor(dc,enabled ? navy : RGB(208,210,221));
    SetBkMode(dc,TRANSPARENT);
    WCHAR label[128] = {};
    GetWindowText(button,label,128);
    UINT flags = DT_CENTER | DT_VCENTER | DT_SINGLELINE;
    const LRESULT ui = SendMessage(button,WM_QUERYUISTATE,0,0);
    if (ui & UISF_HIDEACCEL) flags |= DT_HIDEPREFIX;
    DrawText(dc,label,-1,&r,flags);
    if ((state & BST_FOCUS) && !(ui & UISF_HIDEFOCUS)) {
        InflateRect(&r,-3,-3); DrawFocusRect(dc,&r);
    }
    RestoreDC(dc,saved);
    if (msg==WM_PAINT) EndPaint(button,&ps);
    return 0;
}
extern "C" void __cdecl Style(HWND dialog,int,WCHAR*,void*,void*) {
    HIGHCONTRAST hc = {}; hc.cbSize = sizeof(hc);
    if (SystemParametersInfo(SPI_GETHIGHCONTRAST,sizeof(hc),&hc,0) && (hc.dwFlags & HCF_HIGHCONTRASTON)) return;
    for (int id=IDOK;id<=IDCANCEL;++id) {
        HWND button=GetDlgItem(dialog,id);
        if (button && SetWindowSubclass(button,DrawButton,1,0)) InvalidateRect(button,nullptr,FALSE);
    }
}
