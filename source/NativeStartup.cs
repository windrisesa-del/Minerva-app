using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

// Opt-in QPC timing. No request contents, paths or credentials are recorded.
internal static class StartupTrace
{
    static readonly object Sync = new object();
    static readonly bool Enabled = Environment.GetEnvironmentVariable("MINERVA_STARTUP_TRACE") == "1";
    public static void Mark(string name)
    {
        if (!Enabled) return;
        lock (Sync)
        {
            try
            {
                string file = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, @"local\runtime\logs\startup.tsv");
                File.AppendAllText(file, Stopwatch.GetTimestamp() + "\t" + Stopwatch.Frequency + "\t" + name + Environment.NewLine);
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}

internal sealed class NativeStartup
{
    readonly string root, web, backend, runtime, logs, python, pythonHome, node, git, pg, db, wiki;
    readonly Dictionary<string,string> env = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
    readonly bool production;
    const int WebPort=30142, ApiPort=18000, DbPort=15432, WikiPort=13002;
    public NativeStartup(string local)
    {
        root=Path.GetFullPath(local);
        web=Path.Combine(root,"Minerva"); backend=Path.Combine(web,"backend");
        runtime=Path.Combine(root,"runtime"); logs=Path.Combine(runtime,"logs");
        python=Path.Combine(backend,@".venv\Scripts\python.exe");
        pythonHome=Path.Combine(backend,@".runtime\python\cpython-3.12.13-windows-x86_64-none");
        node=Path.Combine(runtime,@"node\node.exe"); git=Path.Combine(runtime,"git");
        pg=Path.Combine(backend,@".runtime\pgsql\bin"); db=Path.Combine(backend,@".data\postgres");
        wiki=Path.Combine(web,@"services\wikijs\runtime");
        production = !Environment.GetCommandLineArgs().Contains("--dev", StringComparer.OrdinalIgnoreCase);
    }
    public static Task RunAsync(string root) { return Task.Run(() => new NativeStartup(root).Run()); }
    static void Mark(string name) { StartupTrace.Mark("native."+name); }
    static string Url(int port,string path) { return "http://127.0.0.1:"+port+path; }
    static string Q(string s) { return "\""+s.Replace("\"","\\\"")+"\""; }
    string Pg(string exe) { return Path.Combine(pg,exe+".exe"); }
    void Require(string p) { if(!File.Exists(p)) throw new FileNotFoundException(p); }
    void SetEnvironment()
    {
        foreach(DictionaryEntry e in Environment.GetEnvironmentVariables()) env[(string)e.Key]=(string)e.Value;
        string home=Path.Combine(runtime,"home"), tmp=Path.Combine(runtime,"tmp");
        env["USERPROFILE"]=home; env["HOME"]=home; env["APPDATA"]=Path.Combine(home,@"AppData\Roaming");
        env["LOCALAPPDATA"]=Path.Combine(home,@"AppData\Local"); env["TEMP"]=env["TMP"]=tmp;
        env["PI_CODING_AGENT_DIR"]=Path.Combine(home,@".pi\agent"); env["MINERVA_STATE_DIR"]=Path.Combine(home,@".pi\minerva");
        env["NPM_CONFIG_CACHE"]=Path.Combine(runtime,"npm-cache"); env["NPM_CONFIG_PREFIX"]=Path.Combine(runtime,"npm-global");
        string sys=Environment.GetEnvironmentVariable("SystemRoot");
        env["PATH"]=String.Join(";",new[]{Path.GetDirectoryName(node),Path.Combine(git,"cmd"),Path.Combine(git,"bin"),pg,Path.GetDirectoryName(python),sys,Path.Combine(sys,"System32"),Path.Combine(sys,@"System32\WindowsPowerShell\v1.0")});
        env["PI_TELEMETRY"]="0"; env["NEXT_TELEMETRY_DISABLED"]="1";
        env.Remove("MINERVA_DB_READY_FILE");
        env["NODE_ENV"]=production?"production":"development";
        foreach(string k in new[]{"PYTHONHOME","PYTHONPATH","NODE_PATH","MINERVA_WORKBENCH_STORE_PATH","WIKIJS_API_TOKEN"}) env.Remove(k);
        env["DATABASE_URL"]="postgresql+psycopg://minerva@127.0.0.1:"+DbPort+"/minerva";
        env["MINERVA_DATA_API_URL"]=Url(ApiPort,""); env["WIKIJS_URL"]=Url(WikiPort,""); env["WIKIJS_PUBLIC_URL"]=env["WIKIJS_URL"]; env["PGCONNECT_TIMEOUT"]="4";
        foreach(string k in new[]{"APPDATA","LOCALAPPDATA","TEMP","PI_CODING_AGENT_DIR","MINERVA_STATE_DIR"}) Directory.CreateDirectory(env[k]);
        string token=Path.Combine(wiki,@"..\api-token.txt");
        if(File.Exists(token)) env["WIKIJS_API_TOKEN"]=File.ReadAllText(token).Trim();
        string cfg=Path.Combine(backend,@".venv\pyvenv.cfg");
        string value="home = "+pythonHome+"\r\ninclude-system-site-packages = false\r\nversion = 3.12.13";
        if(!File.Exists(cfg)||File.ReadAllText(cfg).Trim()!=value) File.WriteAllText(cfg,value+"\r\n",new UTF8Encoding(false));
    }
    async Task Run()
    {
        Mark("entry"); Directory.CreateDirectory(logs);
        using(var startupLock=new FileStream(Path.Combine(runtime,"startup.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None)) {
            foreach(string file in new[]{node,python,Path.Combine(pythonHome,"python.exe"),Path.Combine(git,@"cmd\git.exe"),Pg("postgres"),Path.Combine(web,@"node_modules\next\dist\bin\next"),Path.Combine(web,@"vendor\pi-core\packages\coding-agent\package.json")}) Require(file);
            foreach(int port in new[]{DbPort,ApiPort,WebPort,WikiPort}) Owner(port);
            if (production) Require(Path.Combine(web, @".next-production\BUILD_ID"));
            string modeFile = Path.Combine(runtime, "web-mode.txt");
            string mode = production ? "production" : "development";
            if (Owner(WebPort) != 0 && (!File.Exists(modeFile) || File.ReadAllText(modeFile) != mode))
                throw new InvalidOperationException(@"切换前端模式前，请先运行 local\minerva-start.ps1 -Stop 停止驻留服务。");
            SetEnvironment(); Mark("environment.end");
            string marker=Path.Combine(runtime,"layout-root.txt");
            string settings=Path.Combine(env["PI_CODING_AGENT_DIR"],"settings.json");
            bool skip=false;
            if(File.Exists(marker) && File.Exists(settings) && String.Equals(File.ReadAllText(marker).Trim(),root,StringComparison.OrdinalIgnoreCase)) {
                // A present, nonempty shellPath is the only same-directory mutation in relocate-state.py.
#if APP_WINDOW_TITLEBAR
                var data = System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, System.Text.Json.JsonElement>>(File.ReadAllText(settings));
                System.Text.Json.JsonElement shell;
                skip = data.TryGetValue("shellPath", out shell) && shell.ValueKind == System.Text.Json.JsonValueKind.String && !String.IsNullOrEmpty(shell.GetString());
#else
                var data = new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<Dictionary<string,object>>(File.ReadAllText(settings));
                object shell; skip=data.TryGetValue("shellPath",out shell) && shell is string && !String.IsNullOrEmpty((string)shell);
#endif
            }
            Mark("relocate.begin");
            if(!skip) RunCommand(python,Q(Path.Combine(root,"relocate-state.py")),root);
            Mark(skip?"relocate.skipped":"relocate.end");
            string gate = Path.Combine(runtime, "tmp", Guid.NewGuid().ToString("N") + ".ready");
            var database = Task.Run(() => {
                try { Database(); }
                catch {
                    File.WriteAllText(gate, "failed");
                    throw;
                }
                File.WriteAllText(gate + ".tmp", "verified");
                File.Move(gate + ".tmp", gate);
                if (File.Exists(Path.Combine(wiki, @"server\index.js"))) StartWiki();
            });
            var apiReady = Task.Run(() => Service("api", ApiPort, Url(ApiPort, "/api/health"), python, backend,
                "-m uvicorn app.main:app --host 127.0.0.1 --port " + ApiPort, 100, gate));
            var webReady = Task.Run(() => {
                // On reopen, avoid rendering the root twice. Navigation still waits for the real UI ready signal.
                bool resident = Owner(WebPort) != 0;
                Service("web", WebPort, Url(WebPort, resident ? "/api/agent/running" : "/"), node, web,
                    Q(Path.Combine(web, @"node_modules\next\dist\bin\next")) + (production ? " start" : " dev") +
                    " -H 127.0.0.1 -p " + WebPort, 240);
                File.WriteAllText(modeFile, mode);
                if (resident) return;
                Mark("pi-preload.begin");
                Mark(Ready(Url(WebPort, "/api/agent/running")) ? "pi-preload.end" : "pi-preload.timeout");
            });
            try { await Task.WhenAll(database, apiReady, webReady); }
            finally { File.Delete(gate); }
            Mark("services.ready");
        }
    }

    void StartWiki()
    {
        try
        {
            Mark("wiki.begin");
            string config = Path.Combine(wiki, "config.yml");
            if (!File.Exists(config)) File.WriteAllText(config, @"port: 13002
bindIP: 127.0.0.1
db:
  type: postgres
  host: 127.0.0.1
  port: 15432
  user: minerva
  pass: ''
  db: minerva_wiki
  ssl: false
  schema: public
logLevel: info
logFormat: default
offline: true
ha: false
dataPath: ./data
bodyParserLimit: 5mb");
            int pid = Owner(WikiPort);
            string identity = Path.Combine(runtime, "wiki-process.txt");
            if (pid == 0) pid = PendingWiki(identity);
            if (pid == 0)
            {
                Mark("wiki.launch");
                pid = Launch(node, "server", wiki, "wiki", null);
                using (var process = Process.GetProcessById(pid))
                    File.WriteAllText(identity, pid + "|" + process.StartTime.ToUniversalTime().Ticks);
            }
            // Record the owner before releasing startup.lock. Only health checks run in the background.
            Task.Run(() => {
                try { WaitForService("wiki", WikiPort, Url(WikiPort, "/healthz"), pid, 60); }
                catch (Exception error) { WikiUnavailable(error); }
            });
        }
        catch (Exception error) { WikiUnavailable(error); }
    }

    int PendingWiki(string file)
    {
        if (!File.Exists(file)) return 0;
        var fields = File.ReadAllText(file).Split('|');
        int pid;
        if (fields.Length != 2 || !Int32.TryParse(fields[0], out pid)) return 0;
        try
        {
            using (var process = Process.GetProcessById(pid))
                if (process.StartTime.ToUniversalTime().Ticks.ToString() == fields[1]
                    && String.Equals(process.MainModule.FileName, node, StringComparison.OrdinalIgnoreCase)) return pid;
        }
        catch (ArgumentException) { }
        catch (InvalidOperationException) { }
        return 0;
    }

    void WikiUnavailable(Exception error)
    {
        Mark("wiki.unavailable");
        Trace.TraceWarning("Wiki.js: {0}", error.Message);
        try { File.AppendAllText(Path.Combine(logs, "native-wiki-diagnostic.log"), error.Message + Environment.NewLine); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    void Database()
    {
        Mark("db.begin");
        int owner=Owner(DbPort);
        if(!File.Exists(Path.Combine(db,"PG_VERSION"))) {
            if(owner!=0) throw new Exception("DB occupied before initialization");
            RunDetachedCommand(Pg("initdb"),"-D "+Q(db)+" -U minerva --encoding=UTF8 --locale=C --auth-local=trust --auth-host=trust",root);
        }
        if(owner==0) {
            Mark("db.pgctl.begin");
            RunDetachedCommand(Pg("pg_ctl"),"-D "+Q(db)+" -l "+Q(Path.Combine(logs,"native-postgres.log"))+" -o "+Q("-h 127.0.0.1 -p "+DbPort)+" -w start",root);
            Mark("db.pgctl.end");
        }
        string args="-X -w -h 127.0.0.1 -p "+DbPort+" -U minerva -d postgres -tAc ";
        Mark("db.queries.begin");
        string query="SELECT current_setting('data_directory'), EXISTS(SELECT 1 FROM pg_database WHERE datname='minerva'), EXISTS(SELECT 1 FROM pg_database WHERE datname='minerva_wiki')";
        if (Owner(DbPort) == 0) throw new Exception("Database listener missing");
        var result=RunCommand(Pg("psql"),args+Q(query),root).Trim().Split('|');
        if(result.Length!=3 || !String.Equals(Path.GetFullPath(result[0]),db,StringComparison.OrdinalIgnoreCase)) throw new Exception("Wrong database cluster");
        if(result[1]!="t") CreateDb("minerva");
        if(result[2]!="t") CreateDb("minerva_wiki");
        Mark("db.queries.end"); Mark("db.ready");
    }
    void CreateDb(string name) { RunCommand(Pg("createdb"),"-w -h 127.0.0.1 -p "+DbPort+" -U minerva "+name,root); }
    // Only serialize handle inheritance during creation. Service readiness stays parallel.
    // Otherwise a long-lived Node process can keep initdb/psql output pipes open.
    static readonly object ProcessCreation = new object();
    static Process Spawn(ProcessStartInfo info)
    {
        lock (ProcessCreation) return Process.Start(info);
    }

    void RunDetachedCommand(string exe,string args,string cwd)
    {
        // pg_ctl spawns a long-lived postgres process. Do not wait for EOF on inherited pipes.
        var info=new ProcessStartInfo(exe,args){WorkingDirectory=cwd,UseShellExecute=false,CreateNoWindow=true};
        info.EnvironmentVariables.Clear(); foreach(var kv in env) info.EnvironmentVariables[kv.Key]=kv.Value;
        using(var p=Spawn(info)) {
            if(!p.WaitForExit(120000)) throw new TimeoutException(exe);
            if(p.ExitCode!=0) throw new Exception(Path.GetFileName(exe)+" exit "+p.ExitCode);
        }
    }
    string RunCommand(string exe,string args,string cwd)
    {
        var info=new ProcessStartInfo(exe,args){WorkingDirectory=cwd,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true};
        info.EnvironmentVariables.Clear(); foreach(var kv in env) info.EnvironmentVariables[kv.Key]=kv.Value;
        using(var p=Spawn(info)) {
            var output=p.StandardOutput.ReadToEndAsync(); var error=p.StandardError.ReadToEndAsync();
            if(!p.WaitForExit(120000)) throw new TimeoutException(exe);
            if (!Task.WaitAll(new Task[] { output, error }, 5000)) throw new TimeoutException("Output pipe: " + exe);
            if(p.ExitCode!=0) throw new Exception(Path.GetFileName(exe)+": "+error.Result);
            return output.Result;
        }
    }
    void Service(string name,int port,string url,string executable,string cwd,string args,int timeout,string gate=null)
    {
        Mark(name+".begin"); int owner=Owner(port);
        if(owner!=0 && Ready(url)) { Mark(name+".ready.reused"); return; }
        int pid=owner;
        if(owner==0) {
            Mark(name+".launch");
            pid=Launch(executable,args,cwd,name,gate);
        }
        WaitForService(name, port, url, pid, timeout);
    }
    void WaitForService(string name, int port, string url, int pid, int timeout)
    {
        var watch=Stopwatch.StartNew();
        while(watch.Elapsed.TotalSeconds<timeout) {
            if(Owner(port)!=0 && Ready(url)) { Mark(name+".ready"); return; }
            try { using(var p=Process.GetProcessById(pid)) if(p.HasExited) throw new Exception(name+" exited"); }
            catch(ArgumentException) { throw new Exception(name+" exited"); }
            Thread.Sleep(port == WikiPort ? 200 : 20);
        }
        throw new TimeoutException(name+" not ready");
    }
    static bool Ready(string url) {
        try {
            var request=(HttpWebRequest)WebRequest.Create(url);
            request.Proxy=null; request.AllowAutoRedirect=false; request.Timeout=4000; request.ReadWriteTimeout=4000;
            using(var response=(HttpWebResponse)request.GetResponse()) return response.StatusCode==HttpStatusCode.OK;
        } catch(WebException) { return false; }
    }
    [DllImport("iphlpapi.dll")] static extern uint GetExtendedTcpTable(IntPtr p,ref int size,bool order,int af,int tableClass,uint reserved);
    int Owner(int port)
    {
        int owner=0;
        // Same IPv4 endpoints checked by the original launcher, using the owner-PID listener table.
        int size=0;
        uint status=GetExtendedTcpTable(IntPtr.Zero,ref size,false,2,3,0);
        if(status!=122) throw new Exception("TCP owner table sizing: "+status);
        size += 4096; // Other listeners can appear between sizing and reading the table.
        IntPtr p=Marshal.AllocHGlobal(size);
        try {
            status=GetExtendedTcpTable(p,ref size,false,2,3,0);
            if(status!=0) throw new Exception("TCP owner table: "+status);
            int count=Marshal.ReadInt32(p);
            for(int i=0;i<count;i++) {
                int offset=4+i*24;
                uint addr=unchecked((uint)Marshal.ReadInt32(p,offset+4)), raw=unchecked((uint)Marshal.ReadInt32(p,offset+8));
                int actual=(int)(((raw&255)<<8)|((raw>>8)&255));
                if(actual!=port || (addr!=0 && addr!=0x0100007f)) continue;
                int pid=Marshal.ReadInt32(p,offset+20);
                using(var proc=Process.GetProcessById(pid)) {
                    string path=Path.GetFullPath(proc.MainModule.FileName);
                    if (addr == 0 || !path.StartsWith(root+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)) throw new Exception("Port "+port+" belongs to a different installation (PID "+pid+")");
                }
                owner=pid;
            }
        } finally { Marshal.FreeHGlobal(p); }
        return owner;
    }
    [StructLayout(LayoutKind.Sequential)] struct SecurityAttributes { public int length; public IntPtr descriptor; [MarshalAs(UnmanagedType.Bool)] public bool inherit; }
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct StartupInfo {
        public int cb; public string reserved,desktop,title; public int x,y,xSize,ySize,xCountChars,yCountChars,fillAttribute,flags; public short showWindow,reserved2; public IntPtr reservedBytes,stdInput,stdOutput,stdError;
    }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr process,thread; public int pid,tid; }
    [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern SafeFileHandle CreateFile(string name,uint access,uint share,ref SecurityAttributes security,uint disposition,uint flags,IntPtr template);
    [DllImport("kernel32.dll",SetLastError=true,CharSet=CharSet.Unicode)] static extern bool CreateProcess(string application,StringBuilder command,IntPtr pa,IntPtr ta,bool inherit,uint flags,IntPtr environment,string directory,ref StartupInfo startup,out ProcessInfo process);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    int Launch(string executable,string args,string cwd,string name,string gate)
    {
        lock (ProcessCreation) return LaunchWithHandles(executable, args, cwd, name, gate);
    }
    int LaunchWithHandles(string executable, string args, string cwd, string name, string gate)
    {
        string log=Path.Combine(logs,"native-"+name+"-"+DateTime.Now.ToString("yyyyMMdd-HHmmssfff")+".log");
        var security=new SecurityAttributes{length=Marshal.SizeOf(typeof(SecurityAttributes)),inherit=true};
        using(var output=CreateFile(log,0x40000000,3,ref security,2,0,IntPtr.Zero))
        using(var input=CreateFile("NUL",0x80000000,3,ref security,3,0,IntPtr.Zero)) {
            if(output.IsInvalid||input.IsInvalid) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            var si=new StartupInfo{cb=Marshal.SizeOf(typeof(StartupInfo)),flags=0x100,stdInput=input.DangerousGetHandle(),stdOutput=output.DangerousGetHandle(),stdError=output.DangerousGetHandle()};
            var variables = new Dictionary<string, string>(env, StringComparer.OrdinalIgnoreCase);
            if (gate != null) variables["MINERVA_DB_READY_FILE"] = gate;
            string block=String.Join("\0",variables.OrderBy(k=>k.Key,StringComparer.OrdinalIgnoreCase).Select(k=>k.Key+"="+k.Value))+"\0\0";
            IntPtr environment=Marshal.StringToHGlobalUni(block);
            try {
                ProcessInfo p;
                if(!CreateProcess(executable,new StringBuilder(Q(executable)+" "+args),IntPtr.Zero,IntPtr.Zero,true,0x08000000|0x400,environment,cwd,ref si,out p)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
                CloseHandle(p.thread); CloseHandle(p.process); return p.pid;
            } finally { Marshal.FreeHGlobal(environment); }
        }
    }
}
