const express = require("express");
const os = require("os");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Helper functions for CPU usage diff tracking
function getCpuTimes() {
  const cpus = os.cpus();
  let user = 0,
    nice = 0,
    sys = 0,
    idle = 0,
    irq = 0;
  cpus.forEach((cpu) => {
    user += cpu.times.user;
    nice += cpu.times.nice;
    sys += cpu.times.sys;
    idle += cpu.times.idle;
    irq += cpu.times.irq;
  });
  return {
    idle: idle,
    total: user + nice + sys + idle + irq,
  };
}

let lastCpuInfo = getCpuTimes();

function getCpuUsage() {
  const current = getCpuTimes();
  const idleDiff = current.idle - lastCpuInfo.idle;
  const totalDiff = current.total - lastCpuInfo.total;
  lastCpuInfo = current;

  if (totalDiff === 0) return 0;
  return Math.min(
    100,
    Math.max(0, Math.round((1 - idleDiff / totalDiff) * 100)),
  );
}

// Helper to fetch AWS metadata with a short timeout (IMDSv2)
async function getEC2Metadata() {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 1000); // 1s timeout to fail fast if not on EC2

  try {
    // 1. Get IMDSv2 Token
    const tokenResponse = await fetch(
      "http://169.254.169.254/latest/api/token",
      {
        method: "PUT",
        headers: {
          "X-aws-ec2-metadata-token-ttl-seconds": "60",
        },
        signal: controller.signal,
      },
    );

    if (!tokenResponse.ok) throw new Error("Failed to get token");
    const token = await tokenResponse.text();

    // 2. Fetch various metadata items using the token
    const fetchMeta = async (path) => {
      const res = await fetch(
        `http://169.254.169.254/latest/meta-data/${path}`,
        {
          headers: { "X-aws-ec2-metadata-token": token },
          signal: controller.signal,
        },
      );
      return res.ok ? await res.text() : null;
    };

    const [instanceId, instanceType, publicIpv4, localIpv4, availabilityZone] =
      await Promise.all([
        fetchMeta("instance-id"),
        fetchMeta("instance-type"),
        fetchMeta("public-ipv4"),
        fetchMeta("local-ipv4"),
        fetchMeta("placement/availability-zone"),
      ]);

    clearTimeout(timeoutId);

    return {
      isEC2: true,
      instanceId,
      instanceType,
      publicIpv4,
      localIpv4,
      availabilityZone,
      region: availabilityZone ? availabilityZone.slice(0, -1) : null,
    };
  } catch (error) {
    clearTimeout(timeoutId);
    return {
      isEC2: false,
      message: "Not running on EC2 or IMDSv2 unreachable",
    };
  }
}

// Endpoint: System & EC2 Info
app.get("/api/info", async (req, res) => {
  const totalMemory = os.totalmem();
  const freeMemory = os.freemem();
  const loadAvg = os.loadavg();
  const cpus = os.cpus();

  const ec2Info = await getEC2Metadata();

  // Sanitize hostname: only expose real hostname if on EC2, otherwise return generic placeholder
  const displayHostname = ec2Info.isEC2
    ? os.hostname()
    : "local-development-server";

  const sysInfo = {
    hostname: displayHostname,
    platform: os.platform(),
    architecture: os.arch(),
    release: os.release(),
    uptime: os.uptime(),
    totalMemory: totalMemory,
    freeMemory: freeMemory,
    usedMemory: totalMemory - freeMemory,
    cpuModel: cpus[0] ? cpus[0].model : "Generic CPU",
    cpuCores: cpus.length,
    loadAverage: loadAvg,
    cpuUsage: getCpuUsage(),
    nodeVersion: process.version,
  };

  res.json({
    system: sysInfo,
    ec2: ec2Info,
    timestamp: new Date().toISOString(),
  });
});

// Endpoint: Environment variables (safe whitelist)
app.get("/api/env", (req, res) => {
  const safeEnv = {};
  const whitelistPrefixes = ["APP_", "EC2_", "NODE_"];
  const whitelistExact = ["PORT"]; // Removed PWD, USER, HOSTNAME to keep it completely private

  Object.keys(process.env).forEach((key) => {
    const isPrefixed = whitelistPrefixes.some((pref) => key.startsWith(pref));
    const isExact = whitelistExact.includes(key);
    if (isPrefixed || isExact) {
      safeEnv[key] = process.env[key];
    }
  });

  res.json({
    env: safeEnv,
    info: "To add custom variables, restart the application with standard export commands (e.g. export APP_COLOR=blue) or set them in pm2 ecosytem file.",
  });
});

// Endpoint: CPU Stress Test (Simulate load)
let stressTimer = null;
app.post("/api/stress", (req, res) => {
  const duration = parseInt(req.body.duration) || 5; // default 5 seconds
  if (duration < 1 || duration > 30) {
    return res
      .status(400)
      .json({ error: "Duration must be between 1 and 30 seconds" });
  }

  if (stressTimer) {
    return res.status(400).json({ error: "A stress test is already running" });
  }

  // Spin up a simple tight loop in intervals to simulate CPU activity without freezing the main event loop permanently
  const start = Date.now();
  const end = start + duration * 1000;

  const runStress = () => {
    if (Date.now() >= end) {
      stressTimer = null;
      console.log("Stress test completed");
      return;
    }

    // Do some heavy math for 100ms
    const blockEnd = Date.now() + 100;
    while (Date.now() < blockEnd) {
      Math.sqrt(Math.random() * Math.random());
    }

    // Yield control back to the event loop, then continue stress test
    stressTimer = setTimeout(runStress, 10);
  };

  stressTimer = setTimeout(runStress, 0);

  res.json({
    status: "started",
    duration: duration,
    message: `CPU stress test scheduled for ${duration} seconds.`,
  });
});

// Endpoint: Stop Stress Test
app.post("/api/stress/stop", (req, res) => {
  if (stressTimer) {
    clearTimeout(stressTimer);
    stressTimer = null;
    return res.json({ status: "stopped", message: "Stress test cancelled." });
  }
  res.json({ status: "not_running", message: "No stress test was running." });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server is running on http://0.0.0.0:${PORT}`);
});
