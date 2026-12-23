using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading.Tasks;
internal static class BenchTrace { public static void Mark(string name) {} }
internal static class CollisionCheck {
  public static int Main(string[] args) {
    if(args.Length!=1) return 2;
    foreach(int port in new[]{30142,18000,15432,13002}) {
      foreach(var address in new[]{IPAddress.Loopback,IPAddress.Any}) {
        using(var scope=new ListenerScope(address,port)) {
          bool rejected=false;
          try { NativeStartup.RunAsync(args[0]).GetAwaiter().GetResult(); }
          catch(Exception e) {
            rejected=e.Message.Contains("Port "+port+" belongs to a different installation");
            Console.WriteLine(address+":"+port+" rejected="+rejected);
          }
          if(!rejected)return 3;
          if(!scope.Listener.Server.IsBound) return 4;
        }
      }
    }
    return 0;
  }
  private sealed class ListenerScope:IDisposable {
    public TcpListener Listener;
    public ListenerScope(IPAddress addr,int port) {Listener=new TcpListener(addr,port);Listener.Start();}
    public void Dispose(){Listener.Stop();}
  }
}
