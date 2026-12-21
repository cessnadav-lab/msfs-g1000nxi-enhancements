using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace G1000NXiFailureStation
{
    internal static class Program
    {
        private const string AppVersion = "1.0.0";

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr LoadLibrary(string lpFileName);

        [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
        private static extern int SimConnect_Open(out IntPtr phSimConnect, string szName, IntPtr hWnd, uint UserEventWin32, IntPtr hEventHandle, uint ConfigIndex);

        [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall)]
        private static extern int SimConnect_Close(IntPtr hSimConnect);

        [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall, CharSet = CharSet.Ansi)]
        private static extern int SimConnect_AddToDataDefinition(IntPtr hSimConnect, uint DefineID, string DatumName, string UnitsName, uint DatumType, float fEpsilon, uint DatumID);

        [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall)]
        private static extern int SimConnect_RequestDataOnSimObjectType(IntPtr hSimConnect, uint RequestID, uint DefineID, uint dwRadiusMeters, uint type);

        [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall)]
        private static extern int SimConnect_SetDataOnSimObject(IntPtr hSimConnect, uint DefineID, uint ObjectID, uint Flags, uint ArrayCount, uint cbUnitSize, IntPtr pDataSet);

        [DllImport("SimConnect.dll", CallingConvention = CallingConvention.StdCall)]
        private static extern int SimConnect_GetNextDispatch(IntPtr hSimConnect, out IntPtr ppData, out uint pcbData);

        private const uint SIMCONNECT_DATATYPE_FLOAT64 = 4;
        private const uint SIMCONNECT_DATATYPE_STRING256 = 9;
        private const int SIMCONNECT_RECV_ID_QUIT = 3;
        private const int SIMCONNECT_RECV_ID_SIMOBJECT_DATA_BYTYPE = 9;

        private const int MAX_LRU_BIT = 20;
        private const int MAX_EXTRA_BIT = 14;
        private const int FULL_LRU_MASK = (1 << (MAX_LRU_BIT + 1)) - 1;
        private const int FULL_EXTRA_MASK = (1 << (MAX_EXTRA_BIT + 1)) - 1;

        [StructLayout(LayoutKind.Sequential, Pack = 1, CharSet = CharSet.Ansi)]
        private struct SimTelemetryPacket
        {
            public double IasKts;
            public double AltFt;
            public double VsFpm;
            public double HdgDeg;
            public double OnGround;
            public double ApMaster;
            public double CdiSource;
            public double ModAlive;
            public double FailLruMask;
            public double FailExtraMask;
            public double EffectiveLruMask;
            public double ActiveAlertCount;
            public double GpsDrActive;
            public double GpsLoiActive;
            public double SysLruOkCount;
            public double MidDisplayBackupActive;
            public double ReversionaryActive;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)]
            public string Title;
        }

        private static readonly object StateLock = new object();
        private static volatile bool Running = true;
        private static bool SimConnected = false;
        private static bool SimConnectDllLoaded = false;
        private static string SimConnectDllPath = "";
        private static SimTelemetryPacket LatestTelemetry = new SimTelemetryPacket { CdiSource = 3, SysLruOkCount = 21, Title = "" };
        private static int DesiredLruMask = 0;
        private static int DesiredExtraMask = 0;
        private static bool NeedsMaskPush = false;
        private static bool AdoptedInitialSimMasks = false;
        private static bool LastSimHwBackupActive = false;
        private static DateTime IgnoreHwBackupSyncUntilUtc = DateTime.MinValue;
        private static int ServerPort = 8780;
        private static string LanUrl = "";
        private static string CachedIndexHtml = "";

        private static int Main(string[] args)
        {
            int port = 8780;
            bool openBrowser = true;
            bool runSelfTest = false;

            for (int i = 0; i < args.Length; i++)
            {
                string a = (args[i] ?? "").Trim();
                if (a.Equals("--self-test", StringComparison.OrdinalIgnoreCase))
                {
                    runSelfTest = true;
                }
                else if (a.Equals("--headless", StringComparison.OrdinalIgnoreCase) || a.Equals("--no-browser", StringComparison.OrdinalIgnoreCase))
                {
                    openBrowser = false;
                }
                else if (a.Equals("--port", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    int parsed;
                    if (int.TryParse(args[++i], out parsed) && parsed >= 1024 && parsed <= 65535)
                    {
                        port = parsed;
                    }
                }
            }

            if (runSelfTest)
            {
                return RunSelfTests();
            }

            ServerPort = port;
            CachedIndexHtml = LoadEmbeddedWebUi();
            LanUrl = DetectLanUrl(port);

            Console.Title = "Garmin G1000 NXi - Avionics Failure Instructor Station v" + AppVersion;
            Console.WriteLine("======================================================================");
            Console.WriteLine("  GARMIN G1000 NXi - AVIONICS FAILURE INSTRUCTOR STATION v" + AppVersion);
            Console.WriteLine("  36-Component Failure Console (Garmin 190-02177-00 Rev. A)");
            Console.WriteLine("======================================================================");

            SimConnectDllLoaded = TryLoadSimConnectDll(out SimConnectDllPath);
            if (SimConnectDllLoaded)
            {
                Console.WriteLine("  SimConnect DLL : " + SimConnectDllPath);
            }
            else
            {
                Console.WriteLine("  [!] SimConnect.dll not found yet - will retry automatically once MSFS starts.");
            }

            TcpListener listener = null;
            for (int attempt = 0; attempt < 10; attempt++)
            {
                int tryPort = port + attempt;
                try
                {
                    listener = new TcpListener(IPAddress.Any, tryPort);
                    listener.Start();
                    port = tryPort;
                    ServerPort = port;
                    LanUrl = DetectLanUrl(port);
                    break;
                }
                catch
                {
                    listener = null;
                }
            }

            if (listener == null)
            {
                Console.Error.WriteLine("ERROR: Could not bind HTTP server on ports " + port + ".." + (port + 9) + ".");
                return 1;
            }

            string localUrl = "http://localhost:" + port + "/";
            Console.WriteLine("  Local Browser  : " + localUrl);
            if (!string.IsNullOrEmpty(LanUrl))
            {
                Console.WriteLine("  iPad / Tablet  : " + LanUrl);
            }
            Console.WriteLine("  Press Ctrl+C to stop the Failure Instructor Station.");
            Console.WriteLine("======================================================================");

            Console.CancelKeyPress += (s, e) =>
            {
                e.Cancel = true;
                Running = false;
                try { listener.Stop(); } catch { }
            };

            var simThread = new Thread(SimConnectLoop) { IsBackground = true, Name = "SimConnectWorker" };
            simThread.Start();

            var httpThread = new Thread(() => HttpAcceptLoop(listener)) { IsBackground = true, Name = "HttpServerWorker" };
            httpThread.Start();

            if (openBrowser)
            {
                try
                {
                    Process.Start(new ProcessStartInfo(localUrl) { UseShellExecute = true });
                }
                catch { }
            }

            while (Running)
            {
                Thread.Sleep(250);
            }

            try { listener.Stop(); } catch { }
            return 0;
        }

        private static string LoadEmbeddedWebUi()
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream s = asm.GetManifestResourceStream("index.html"))
            {
                if (s != null)
                {
                    using (var sr = new StreamReader(s, Encoding.UTF8))
                    {
                        return sr.ReadToEnd();
                    }
                }
            }
            string diskFallback = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "webui", "index.html");
            if (File.Exists(diskFallback))
            {
                return File.ReadAllText(diskFallback, Encoding.UTF8);
            }
            return "<html><body><h1>index.html resource missing</h1></body></html>";
        }

        private static string DetectLanUrl(int port)
        {
            string fallback = "";
            try
            {
                foreach (NetworkInterface ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up) continue;
                    if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback || ni.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                    string desc = ((ni.Name ?? "") + " " + (ni.Description ?? "")).ToLowerInvariant();
                    bool isVirtual = desc.Contains("vethernet") || desc.Contains("wsl") || desc.Contains("hyper-v")
                        || desc.Contains("vmware") || desc.Contains("virtualbox") || desc.Contains("tailscale") || desc.Contains("zerotier");

                    foreach (UnicastIPAddressInformation ip in ni.GetIPProperties().UnicastAddresses)
                    {
                        if (ip.Address.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(ip.Address)) continue;
                        string s = ip.Address.ToString();
                        bool isPrivate = s.StartsWith("192.168.") || s.StartsWith("10.") || IsRfc1918172(s);
                        if (!isPrivate) continue;
                        string url = "http://" + s + ":" + port + "/";
                        if (!isVirtual) return url;
                        if (string.IsNullOrEmpty(fallback)) fallback = url;
                    }
                }
            }
            catch { }
            return fallback;
        }

        private static bool IsRfc1918172(string ip)
        {
            if (!ip.StartsWith("172.")) return false;
            string[] parts = ip.Split('.');
            int second;
            return parts.Length == 4 && int.TryParse(parts[1], out second) && second >= 16 && second <= 31;
        }

        private static bool TryLoadSimConnectDll(out string loadedPath)
        {
            var candidates = new List<string>();
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            candidates.Add(Path.Combine(baseDir, "SimConnect.dll"));

            // Check running MSFS 2024 and MSFS 2020 processes first
            foreach (string procName in new[] { "FlightSimulator2024", "FlightSimulator" })
            {
                try
                {
                    Process[] procs = Process.GetProcessesByName(procName);
                    if (procs.Length > 0)
                    {
                        try
                        {
                            string exeDir = Path.GetDirectoryName(procs[0].MainModule.FileName);
                            if (!string.IsNullOrEmpty(exeDir))
                            {
                                candidates.Add(Path.Combine(exeDir, "SimConnect.dll"));
                            }
                        }
                        catch { }
                    }
                }
                catch { }
            }

            // Common MSFS 2020 & MSFS 2024 install paths (Steam, Xbox/Store, SDK)
            string[] commonDirs = new[]
            {
                @"C:\Program Files (x86)\Steam\steamapps\common\MicrosoftFlightSimulator",
                @"C:\Program Files (x86)\Steam\steamapps\common\Limitless",
                @"C:\Program Files (x86)\Steam\steamapps\common\MSFS2024",
                @"D:\SteamLibrary\steamapps\common\MicrosoftFlightSimulator",
                @"D:\SteamLibrary\steamapps\common\Limitless",
                @"E:\SteamLibrary\steamapps\common\MicrosoftFlightSimulator",
                @"E:\SteamLibrary\steamapps\common\Limitless",
                @"C:\XboxGames\Microsoft Flight Simulator\Content",
                @"C:\XboxGames\Microsoft Flight Simulator 2024\Content",
                @"D:\XboxGames\Microsoft Flight Simulator\Content",
                @"D:\XboxGames\Microsoft Flight Simulator 2024\Content",
                @"C:\MSFS SDK\SimConnect SDK\lib",
                @"C:\MSFS 2024 SDK\SimConnect SDK\lib"
            };
            foreach (string dir in commonDirs)
            {
                candidates.Add(Path.Combine(dir, "SimConnect.dll"));
            }

            try
            {
                string vdf = @"C:\Program Files (x86)\Steam\steamapps\libraryfolders.vdf";
                if (File.Exists(vdf))
                {
                    foreach (Match m in Regex.Matches(File.ReadAllText(vdf), "\"path\"\\s+\"([^\"]+)\""))
                    {
                        string libPath = m.Groups[1].Value.Replace("\\\\", "\\");
                        candidates.Add(Path.Combine(libPath, "steamapps", "common", "MicrosoftFlightSimulator", "SimConnect.dll"));
                        candidates.Add(Path.Combine(libPath, "steamapps", "common", "Limitless", "SimConnect.dll"));
                    }
                }
            }
            catch { }

            foreach (string c in candidates)
            {
                if (!string.IsNullOrEmpty(c) && File.Exists(c))
                {
                    IntPtr mod = LoadLibrary(c);
                    if (mod != IntPtr.Zero)
                    {
                        loadedPath = c;
                        return true;
                    }
                }
            }

            loadedPath = "";
            return false;
        }

        private static void WriteSimDouble(IntPtr hSim, uint defId, double val)
        {
            IntPtr ptr = Marshal.AllocHGlobal(8);
            try
            {
                Marshal.StructureToPtr(val, ptr, false);
                SimConnect_SetDataOnSimObject(hSim, defId, 0, 0, 1, 8, ptr);
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }
        }

        private static void PushFailureMasksToSim(IntPtr hSim, int lruMask, int extraMask)
        {
            bool gps1 = (lruMask & (1 << 11)) != 0 || (lruMask & (1 << 7)) != 0;
            bool gps2 = (lruMask & (1 << 12)) != 0 || (lruMask & (1 << 8)) != 0;
            bool waas = (extraMask & (1 << 0)) != 0;
            bool raim = (extraMask & (1 << 1)) != 0;
            bool dispBkp = (extraMask & (1 << 8)) != 0;

            lock (StateLock)
            {
                LastSimHwBackupActive = dispBkp;
                IgnoreHwBackupSyncUntilUtc = DateTime.UtcNow.AddMilliseconds(500);
            }

            WriteSimDouble(hSim, 2, lruMask);
            WriteSimDouble(hSim, 3, extraMask);
            WriteSimDouble(hSim, 4, gps1 ? 1.0 : 0.0);
            WriteSimDouble(hSim, 5, gps2 ? 1.0 : 0.0);
            WriteSimDouble(hSim, 6, waas ? 1.0 : 0.0);
            WriteSimDouble(hSim, 7, raim ? 1.0 : 0.0);
            WriteSimDouble(hSim, 8, dispBkp ? 1.0 : 0.0);
            WriteSimDouble(hSim, 9, dispBkp ? 1.0 : 0.0);
        }

        private static void SimConnectLoop()
        {
            IntPtr hSim = IntPtr.Zero;
            while (Running)
            {
                try
                {
                    if (!SimConnectDllLoaded)
                    {
                        SimConnectDllLoaded = TryLoadSimConnectDll(out SimConnectDllPath);
                        if (!SimConnectDllLoaded)
                        {
                            Thread.Sleep(2000);
                            continue;
                        }
                        Console.WriteLine("[" + DateTime.Now.ToString("HH:mm:ss") + "] Loaded SimConnect DLL: " + SimConnectDllPath);
                    }

                    if (hSim == IntPtr.Zero)
                    {
                        int hr = SimConnect_Open(out hSim, "G1000NXiFailureStation", IntPtr.Zero, 0, IntPtr.Zero, 0);
                        if (hr != 0 || hSim == IntPtr.Zero)
                        {
                            hSim = IntPtr.Zero;
                            lock (StateLock) { SimConnected = false; }
                            Thread.Sleep(1500);
                            continue;
                        }

                        // Def 1: Compact Telemetry + Avionics Failure State
                        SimConnect_AddToDataDefinition(hSim, 1, "AIRSPEED INDICATED", "knots", SIMCONNECT_DATATYPE_FLOAT64, 0, 0);
                        SimConnect_AddToDataDefinition(hSim, 1, "INDICATED ALTITUDE", "feet", SIMCONNECT_DATATYPE_FLOAT64, 0, 1);
                        SimConnect_AddToDataDefinition(hSim, 1, "VERTICAL SPEED", "feet per minute", SIMCONNECT_DATATYPE_FLOAT64, 0, 2);
                        SimConnect_AddToDataDefinition(hSim, 1, "PLANE HEADING DEGREES MAGNETIC", "degrees", SIMCONNECT_DATATYPE_FLOAT64, 0, 3);
                        SimConnect_AddToDataDefinition(hSim, 1, "SIM ON GROUND", "Bool", SIMCONNECT_DATATYPE_FLOAT64, 0, 4);
                        SimConnect_AddToDataDefinition(hSim, 1, "AUTOPILOT MASTER", "Bool", SIMCONNECT_DATATYPE_FLOAT64, 0, 5);
                        SimConnect_AddToDataDefinition(hSim, 1, "L:PFD_CDI_Source", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 6);
                        SimConnect_AddToDataDefinition(hSim, 1, "L:WTG1000_MOD_ALIVE", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 7);
                        SimConnect_AddToDataDefinition(hSim, 1, "L:WTG1000_FAIL_LRU_MASK", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 8);
                        SimConnect_AddToDataDefinition(hSim, 1, "L:WTG1000_FAIL_EXTRA_MASK", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 9);
                        SimConnect_AddToDataDefinition(hSim, 1, "L:WTG1000_EFFECTIVE_LRU_MASK", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 10);
                        SimConnect_AddToDataDefinition(hSim, 1, "L:WTG1000_ACTIVE_ALERT_COUNT", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 11);
                        SimConnect_AddToDataDefinition(hSim, 1, "L:WTG1000_GPS_DR_ACTIVE", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 12);
                        SimConnect_AddToDataDefinition(hSim, 1, "L:WTG1000_GPS_LOI_ACTIVE", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 13);
                        SimConnect_AddToDataDefinition(hSim, 1, "L:CT182T_SYS_LRU_OK_COUNT", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 14);
                        SimConnect_AddToDataDefinition(hSim, 1, "L:AS1000_MID_Display_Backup_Active", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 15);
                        SimConnect_AddToDataDefinition(hSim, 1, "L:WTG1000_REVERSIONARY_ACTIVE", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 16);
                        SimConnect_AddToDataDefinition(hSim, 1, "TITLE", null, SIMCONNECT_DATATYPE_STRING256, 0, 17);

                        // Defs 2..9: Failure L:Var write channels
                        SimConnect_AddToDataDefinition(hSim, 2, "L:WTG1000_FAIL_LRU_MASK", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 0);
                        SimConnect_AddToDataDefinition(hSim, 3, "L:WTG1000_FAIL_EXTRA_MASK", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 0);
                        SimConnect_AddToDataDefinition(hSim, 4, "L:WTG1000_FAIL_GPS1", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 0);
                        SimConnect_AddToDataDefinition(hSim, 5, "L:WTG1000_FAIL_GPS2", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 0);
                        SimConnect_AddToDataDefinition(hSim, 6, "L:WTG1000_FAIL_WAAS", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 0);
                        SimConnect_AddToDataDefinition(hSim, 7, "L:WTG1000_FAIL_RAIM", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 0);
                        SimConnect_AddToDataDefinition(hSim, 8, "L:AS1000_MID_Display_Backup_Active", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 0);
                        SimConnect_AddToDataDefinition(hSim, 9, "L:AS1000_MIDCom_Display_Backup_Active", "Number", SIMCONNECT_DATATYPE_FLOAT64, 0, 0);

                        lock (StateLock)
                        {
                            SimConnected = true;
                            if (DesiredLruMask != 0 || DesiredExtraMask != 0)
                            {
                                NeedsMaskPush = true;
                                AdoptedInitialSimMasks = true;
                            }
                        }
                        Console.WriteLine("[" + DateTime.Now.ToString("HH:mm:ss") + "] Connected to MSFS via SimConnect.");
                    }

                    int pushLru = 0, pushExtra = 0;
                    bool doPush = false;
                    lock (StateLock)
                    {
                        if (NeedsMaskPush)
                        {
                            pushLru = DesiredLruMask;
                            pushExtra = DesiredExtraMask;
                            NeedsMaskPush = false;
                            AdoptedInitialSimMasks = true;
                            doPush = true;
                        }
                    }
                    if (doPush)
                    {
                        PushFailureMasksToSim(hSim, pushLru, pushExtra);
                    }

                    int reqHr = SimConnect_RequestDataOnSimObjectType(hSim, 1, 1, 0, 0);
                    if (reqHr != 0)
                    {
                        try { SimConnect_Close(hSim); } catch { }
                        hSim = IntPtr.Zero;
                        lock (StateLock) { SimConnected = false; AdoptedInitialSimMasks = false; }
                        Thread.Sleep(1000);
                        continue;
                    }

                    Thread.Sleep(150);

                    IntPtr pData;
                    uint cbData;
                    bool quitReceived = false;
                    while (SimConnect_GetNextDispatch(hSim, out pData, out cbData) == 0)
                    {
                        int recvId = Marshal.ReadInt32(pData, 8);
                        if (recvId == SIMCONNECT_RECV_ID_QUIT)
                        {
                            quitReceived = true;
                            break;
                        }
                        if (recvId == SIMCONNECT_RECV_ID_SIMOBJECT_DATA_BYTYPE)
                        {
                            SimTelemetryPacket pkt = (SimTelemetryPacket)Marshal.PtrToStructure(IntPtr.Add(pData, 40), typeof(SimTelemetryPacket));
                            SyncTelemetryAndMasks(pkt);
                        }
                    }

                    if (quitReceived)
                    {
                        try { SimConnect_Close(hSim); } catch { }
                        hSim = IntPtr.Zero;
                        lock (StateLock) { SimConnected = false; AdoptedInitialSimMasks = false; }
                        Console.WriteLine("[" + DateTime.Now.ToString("HH:mm:ss") + "] Disconnected from MSFS.");
                    }
                }
                catch
                {
                    if (hSim != IntPtr.Zero)
                    {
                        try { SimConnect_Close(hSim); } catch { }
                        hSim = IntPtr.Zero;
                    }
                    lock (StateLock) { SimConnected = false; AdoptedInitialSimMasks = false; }
                    Thread.Sleep(1500);
                }
            }

            if (hSim != IntPtr.Zero)
            {
                try { SimConnect_Close(hSim); } catch { }
            }
        }

        private static void SyncTelemetryAndMasks(SimTelemetryPacket pkt)
        {
            lock (StateLock)
            {
                LatestTelemetry = pkt;
                int simLru = Math.Max(0, (int)Math.Round(pkt.FailLruMask)) & FULL_LRU_MASK;
                int simExtra = Math.Max(0, (int)Math.Round(pkt.FailExtraMask)) & FULL_EXTRA_MASK;
                bool simHwBackup = pkt.MidDisplayBackupActive > 0.5;

                if (!AdoptedInitialSimMasks)
                {
                    DesiredLruMask = simLru;
                    DesiredExtraMask = simExtra;
                    LastSimHwBackupActive = simHwBackup;
                    if (simHwBackup) DesiredExtraMask |= (1 << 8);
                    AdoptedInitialSimMasks = true;
                }
                else if (!NeedsMaskPush)
                {
                    if (DateTime.UtcNow >= IgnoreHwBackupSyncUntilUtc && simHwBackup != LastSimHwBackupActive)
                    {
                        LastSimHwBackupActive = simHwBackup;
                        if (simHwBackup) DesiredExtraMask |= (1 << 8);
                        else DesiredExtraMask &= ~(1 << 8);
                        NeedsMaskPush = true;
                        Console.WriteLine("[" + DateTime.Now.ToString("HH:mm:ss") + "] Cockpit DISPLAY BACKUP button -> " + (simHwBackup ? "ACTIVE" : "NORMAL"));
                    }
                    else if (simLru != DesiredLruMask || simExtra != DesiredExtraMask)
                    {
                        NeedsMaskPush = true;
                    }
                }
            }
        }

        internal static int ComputeEffectiveLruMaskFallback(int raw)
        {
            int eff = raw & FULL_LRU_MASK;
            bool gia1 = (eff & (1 << 7)) != 0;
            bool gia2 = (eff & (1 << 8)) != 0;
            bool gdu1 = (eff & (1 << 4)) != 0;
            bool gdu2 = (eff & (1 << 5)) != 0;
            if (gia1 || gdu1) eff |= (1 << 0);
            if (gia2 || gdu2) eff |= (1 << 1);
            if (gia1) { eff |= (1 << 11); eff |= (1 << 14); }
            if (gia2) { eff |= (1 << 12); eff |= (1 << 15); }
            return eff;
        }

        internal static Dictionary<string, object> BuildStateSnapshot()
        {
            var d = new Dictionary<string, object>();
            lock (StateLock)
            {
                int effMask = ComputeEffectiveLruMaskFallback(DesiredLruMask);
                if (SimConnected && LatestTelemetry.ModAlive >= 723 && DesiredLruMask == (int)Math.Round(LatestTelemetry.FailLruMask))
                {
                    effMask = Math.Max(effMask, (int)Math.Round(LatestTelemetry.EffectiveLruMask) & FULL_LRU_MASK);
                }

                d["version"] = AppVersion;
                d["simConnected"] = SimConnected;
                d["aircraft"] = string.IsNullOrWhiteSpace(LatestTelemetry.Title) ? "---" : LatestTelemetry.Title.Trim();
                d["iasKts"] = Math.Round(LatestTelemetry.IasKts, 1);
                d["altFt"] = Math.Round(LatestTelemetry.AltFt, 0);
                d["vsFpm"] = Math.Round(LatestTelemetry.VsFpm, 0);
                d["hdgDeg"] = Math.Round(LatestTelemetry.HdgDeg, 0);
                d["onGround"] = LatestTelemetry.OnGround > 0.5;
                d["apMaster"] = LatestTelemetry.ApMaster > 0.5;
                d["cdiSource"] = (int)Math.Round(LatestTelemetry.CdiSource);
                d["modAlive"] = (int)Math.Round(LatestTelemetry.ModAlive);
                d["lruMask"] = DesiredLruMask;
                d["extraMask"] = DesiredExtraMask;
                d["effectiveLruMask"] = effMask;
                d["activeAlertCount"] = (int)Math.Round(LatestTelemetry.ActiveAlertCount);
                d["gpsDrActive"] = LatestTelemetry.GpsDrActive > 0.5;
                d["gpsLoiActive"] = LatestTelemetry.GpsLoiActive > 0.5;
                d["displayBackupActive"] = ((DesiredExtraMask & (1 << 8)) != 0) || (LatestTelemetry.ReversionaryActive > 0.5);
                d["lanUrl"] = LanUrl;
            }
            return d;
        }

        internal static void HandleActionJson(string bodyJson)
        {
            var ser = new JavaScriptSerializer();
            var req = ser.Deserialize<Dictionary<string, object>>(string.IsNullOrWhiteSpace(bodyJson) ? "{}" : bodyJson);
            if (req == null || !req.ContainsKey("cmd")) return;
            string cmd = Convert.ToString(req["cmd"] ?? "");

            lock (StateLock)
            {
                if (cmd == "resetAll")
                {
                    DesiredLruMask = 0;
                    DesiredExtraMask = 0;
                    NeedsMaskPush = true;
                    Console.WriteLine("[" + DateTime.Now.ToString("HH:mm:ss") + "] All failures cleared.");
                }
                else if (cmd == "setBit")
                {
                    string mask = Convert.ToString(req.ContainsKey("mask") ? req["mask"] : "lru");
                    int bit = Convert.ToInt32(req.ContainsKey("bit") ? req["bit"] : -1);
                    bool val = Convert.ToBoolean(req.ContainsKey("value") ? req["value"] : false);
                    if (mask == "lru" && bit >= 0 && bit <= MAX_LRU_BIT)
                    {
                        if (val) DesiredLruMask |= (1 << bit);
                        else DesiredLruMask &= ~(1 << bit);
                        NeedsMaskPush = true;
                        Console.WriteLine("[" + DateTime.Now.ToString("HH:mm:ss") + "] Set LRU bit " + bit + " = " + val + " (LRU=" + DesiredLruMask + ", EXTRA=" + DesiredExtraMask + ")");
                    }
                    else if (mask == "extra" && bit >= 0 && bit <= MAX_EXTRA_BIT)
                    {
                        if (val) DesiredExtraMask |= (1 << bit);
                        else DesiredExtraMask &= ~(1 << bit);
                        NeedsMaskPush = true;
                        Console.WriteLine("[" + DateTime.Now.ToString("HH:mm:ss") + "] Set EXTRA bit " + bit + " = " + val + " (LRU=" + DesiredLruMask + ", EXTRA=" + DesiredExtraMask + ")");
                    }
                }
                else if (cmd == "setMasks")
                {
                    int nextLru = req.ContainsKey("lruMask") && req["lruMask"] != null ? Convert.ToInt32(req["lruMask"]) : 0;
                    int nextExtra = req.ContainsKey("extraMask") && req["extraMask"] != null ? Convert.ToInt32(req["extraMask"]) : 0;
                    DesiredLruMask = Math.Max(0, nextLru) & FULL_LRU_MASK;
                    DesiredExtraMask = Math.Max(0, nextExtra) & FULL_EXTRA_MASK;
                    NeedsMaskPush = true;
                    Console.WriteLine("[" + DateTime.Now.ToString("HH:mm:ss") + "] Applied scenario (LRU=" + DesiredLruMask + ", EXTRA=" + DesiredExtraMask + ")");
                }
            }
        }

        private static void HttpAcceptLoop(TcpListener listener)
        {
            while (Running)
            {
                try
                {
                    TcpClient client = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(HandleHttpClient, client);
                }
                catch
                {
                    if (!Running) break;
                }
            }
        }

        private static void HandleHttpClient(object state)
        {
            using (TcpClient client = (TcpClient)state)
            {
                try
                {
                    client.ReceiveTimeout = 5000;
                    client.SendTimeout = 5000;
                    using (NetworkStream ns = client.GetStream())
                    {
                        byte[] buf = new byte[16384];
                        int total = 0;
                        int headerEnd = -1;
                        while (total < buf.Length)
                        {
                            int n = ns.Read(buf, total, buf.Length - total);
                            if (n <= 0) break;
                            total += n;
                            headerEnd = FindHeaderEnd(buf, total);
                            if (headerEnd >= 0) break;
                        }
                        if (headerEnd < 0) return;

                        string headerStr = Encoding.ASCII.GetString(buf, 0, headerEnd);
                        string[] lines = headerStr.Split(new[] { "\r\n" }, StringSplitOptions.None);
                        if (lines.Length == 0) return;
                        string[] reqParts = lines[0].Split(' ');
                        if (reqParts.Length < 2) return;

                        string method = reqParts[0].ToUpperInvariant();
                        string path = reqParts[1].Split('?')[0];

                        int contentLength = 0;
                        foreach (string ln in lines)
                        {
                            if (ln.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                            {
                                int.TryParse(ln.Substring(15).Trim(), out contentLength);
                            }
                        }

                        int bodyStart = headerEnd + 4;
                        int bodyHave = total - bodyStart;
                        int safeLen = Math.Min(Math.Max(0, contentLength), 65536);
                        byte[] bodyBytes = new byte[safeLen];
                        if (safeLen > 0)
                        {
                            int copyFirst = Math.Min(bodyHave, safeLen);
                            if (copyFirst > 0) Array.Copy(buf, bodyStart, bodyBytes, 0, copyFirst);
                            int offset = copyFirst;
                            while (offset < safeLen)
                            {
                                int r = ns.Read(bodyBytes, offset, safeLen - offset);
                                if (r <= 0) break;
                                offset += r;
                            }
                        }

                        if (method == "OPTIONS")
                        {
                            SendHttpResponse(ns, "204 No Content", "text/plain", new byte[0]);
                            return;
                        }

                        var ser = new JavaScriptSerializer();
                        string bodyStr = safeLen > 0 ? Encoding.UTF8.GetString(bodyBytes) : "{}";

                        if (method == "GET" && (path == "/" || path == "/index.html"))
                        {
                            SendHttpResponse(ns, "200 OK", "text/html; charset=utf-8", Encoding.UTF8.GetBytes(CachedIndexHtml));
                            return;
                        }

                        if (method == "GET" && path == "/api/state")
                        {
                            SendJson(ns, ser, "200 OK", BuildStateSnapshot());
                            return;
                        }

                        if (method == "POST" && path == "/api/action")
                        {
                            HandleActionJson(bodyStr);
                            Thread.Sleep(50);
                            SendJson(ns, ser, "200 OK", BuildStateSnapshot());
                            return;
                        }

                        SendHttpResponse(ns, "404 Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not Found"));
                    }
                }
                catch { }
            }
        }

        private static void SendJson(NetworkStream ns, JavaScriptSerializer ser, string status, object payload)
        {
            string json = ser.Serialize(payload);
            SendHttpResponse(ns, status, "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
        }

        private static int FindHeaderEnd(byte[] buf, int len)
        {
            for (int i = 0; i <= len - 4; i++)
            {
                if (buf[i] == 13 && buf[i + 1] == 10 && buf[i + 2] == 13 && buf[i + 3] == 10)
                {
                    return i;
                }
            }
            return -1;
        }

        private static void SendHttpResponse(NetworkStream ns, string status, string contentType, byte[] body)
        {
            string hdr =
                "HTTP/1.1 " + status + "\r\n" +
                "Content-Type: " + contentType + "\r\n" +
                "Content-Length: " + body.Length + "\r\n" +
                "Cache-Control: no-store, no-cache\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
                "Access-Control-Allow-Headers: Content-Type\r\n" +
                "Connection: close\r\n\r\n";
            byte[] hdrBytes = Encoding.ASCII.GetBytes(hdr);
            ns.Write(hdrBytes, 0, hdrBytes.Length);
            if (body.Length > 0)
            {
                ns.Write(body, 0, body.Length);
            }
            ns.Flush();
        }

        private static int RunSelfTests()
        {
            int passed = 0;
            Action<bool, string> check = (cond, msg) =>
            {
                if (!cond) throw new Exception("SELF-TEST FAILED: " + msg);
                passed++;
            };

            try
            {
                // 1. Embedded HTML resource loaded and failures-only (no armed triggers or ATC clutter)
                string html = LoadEmbeddedWebUi();
                check(html.Contains("GARMIN G1000 NXi") && html.Contains("Quick Scenarios") && html.Contains("Specific System Failures"),
                    "Embedded index.html missing expected failures console sections");
                check(!html.Contains("openArmModal") && !html.Contains("wsPaneIfr") && !html.Contains("debriefModal"),
                    "Embedded index.html must not contain armed trigger or IFR ATC remnants");

                // 2. setBit toggles LRU & EXTRA bits cleanly and clamps out-of-range bits
                HandleActionJson("{\"cmd\":\"resetAll\"}");
                HandleActionJson("{\"cmd\":\"setBit\",\"mask\":\"lru\",\"bit\":13,\"value\":true}");
                var st = BuildStateSnapshot();
                check((int)st["lruMask"] == (1 << 13), "GRS1 (LRU bit 13) set failed");

                HandleActionJson("{\"cmd\":\"setBit\",\"mask\":\"extra\",\"bit\":13,\"value\":true}");
                st = BuildStateSnapshot();
                check((int)st["extraMask"] == (1 << 13), "PITOT_BLOCKED (EXTRA bit 13) set failed");

                HandleActionJson("{\"cmd\":\"setBit\",\"mask\":\"lru\",\"bit\":99,\"value\":true}");
                HandleActionJson("{\"cmd\":\"setBit\",\"mask\":\"extra\",\"bit\":25,\"value\":true}");
                st = BuildStateSnapshot();
                check((int)st["lruMask"] == (1 << 13) && (int)st["extraMask"] == (1 << 13), "Out-of-range bits must be ignored");

                // 3. GIA1/GIA2/GDU1/GDU2 cascade calculation
                int gia1Eff = ComputeEffectiveLruMaskFallback(1 << 7);
                check((gia1Eff & (1 << 0)) != 0 && (gia1Eff & (1 << 11)) != 0 && (gia1Eff & (1 << 14)) != 0,
                    "GIA1 must cascade to COM1 (0), GPS1 (11), GS1 (14)");
                int gia2Eff = ComputeEffectiveLruMaskFallback(1 << 8);
                check((gia2Eff & (1 << 1)) != 0 && (gia2Eff & (1 << 12)) != 0 && (gia2Eff & (1 << 15)) != 0,
                    "GIA2 must cascade to COM2 (1), GPS2 (12), GS2 (15)");
                int gdu1Eff = ComputeEffectiveLruMaskFallback(1 << 4);
                check((gdu1Eff & (1 << 0)) != 0 && (gdu1Eff & (1 << 11)) == 0,
                    "GDU1 must cascade to COM1 (0) only");
                int gdu2Eff = ComputeEffectiveLruMaskFallback(1 << 5);
                check((gdu2Eff & (1 << 1)) != 0 && (gdu2Eff & (1 << 12)) == 0,
                    "GDU2 must cascade to COM2 (1) only");

                // 4. setMasks applies preset and DISPLAY BACKUP flag updates displayBackupActive
                HandleActionJson("{\"cmd\":\"setMasks\",\"lruMask\":6144,\"extraMask\":256}");
                st = BuildStateSnapshot();
                check((int)st["lruMask"] == ((1 << 11) | (1 << 12)) && (int)st["extraMask"] == (1 << 8) && (bool)st["displayBackupActive"],
                    "setMasks preset + DISPLAY BACKUP failed");

                // 5. resetAll clears all faults
                HandleActionJson("{\"cmd\":\"resetAll\"}");
                st = BuildStateSnapshot();
                check((int)st["lruMask"] == 0 && (int)st["extraMask"] == 0 && !(bool)st["displayBackupActive"],
                    "resetAll failed to clear masks");

                // 6. Cockpit hardware DISPLAY BACKUP toggle sync
                SyncTelemetryAndMasks(new SimTelemetryPacket { FailLruMask = 0, FailExtraMask = 0, MidDisplayBackupActive = 0 });
                IgnoreHwBackupSyncUntilUtc = DateTime.MinValue;
                NeedsMaskPush = false;
                SyncTelemetryAndMasks(new SimTelemetryPacket { FailLruMask = 0, FailExtraMask = 0, MidDisplayBackupActive = 1 });
                st = BuildStateSnapshot();
                check(((int)st["extraMask"] & (1 << 8)) != 0 && (bool)st["displayBackupActive"],
                    "Hardware DISPLAY BACKUP button sync failed");

                Console.WriteLine("ALL " + passed + "/" + passed + " FAILURE INSTRUCTOR STATION C# ASSERTIONS PASSED!");
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(ex.Message);
                return 1;
            }
        }
    }
}
