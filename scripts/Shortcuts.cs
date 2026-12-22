// Only OS-registered accelerators produce WM_HOTKEY. No keyboard hook.
// The parent sends a list of numeric modifier/key pairs. Pipe EOF releases all.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

class Shortcuts {
  [StructLayout(LayoutKind.Sequential)]
  struct Msg { public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public int x,y; public uint extra; }
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
  [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr hwnd, int id);
  [DllImport("user32.dll")] static extern bool PeekMessage(out Msg m, IntPtr hwnd, uint min, uint max, uint flags);
  static readonly AutoResetEvent update = new AutoResetEvent(false);
  static string pending;
  static volatile bool done;
  static void Read() {
    try { string s; while ((s=Console.ReadLine())!=null) { Interlocked.Exchange(ref pending,s); update.Set(); } }
    finally { done=true;update.Set(); }
  }
  static void Main(){
    const uint HOTKEY=0x0312;
    var active=new List<int>();
    new Thread(Read){IsBackground=true}.Start();
    while(!done) {
      string line=Interlocked.Exchange(ref pending,null);
      Msg msg;
      if(line!=null){
        foreach(int id in active)UnregisterHotKey(IntPtr.Zero,id);
        active.Clear();
        while(PeekMessage(out msg,IntPtr.Zero,HOTKEY,HOTKEY,1)){}
        string[] seq=line.Split(' ');
        for(int i=1;i<seq.Length && i<=128;i++){
          uint pair;
          if(!UInt32.TryParse(seq[i],out pair))continue;
          uint key=pair&255, mods=pair>>8;
          if(mods>15||key==0||((mods&11)==0&&(key<124||key>135)))continue;
          if(RegisterHotKey(IntPtr.Zero,i,mods|0x4000,key))active.Add(i);
        }
        Console.WriteLine("registered "+seq[0]+" "+String.Join(" ",active));
      }
      while(PeekMessage(out msg,IntPtr.Zero,HOTKEY,HOTKEY,1)) {
        int id=(int)msg.wParam.ToUInt32();
        if(active.Contains(id))Console.WriteLine("press "+id);
      }
      update.WaitOne(15);
    }
    foreach(int id in active)UnregisterHotKey(IntPtr.Zero,id);
  }
}
