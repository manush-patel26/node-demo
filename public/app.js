document.addEventListener("DOMContentLoaded", () => {
  // Initialize Lucide icons
  lucide.createIcons();

  // DOM Elements
  const cpuProgress = document.getElementById("cpu-progress");
  const cpuVal = document.getElementById("cpu-val");
  const memProgress = document.getElementById("mem-progress");
  const memVal = document.getElementById("mem-val");
  const memDetails = document.getElementById("mem-details");
  const systemUptime = document.getElementById("system-uptime");
  const systemOs = document.getElementById("system-os");

  const envBadge = document.getElementById("env-badge");
  const envBadgeText = document.getElementById("env-badge-text");

  const ec2UnreachableMsg = document.getElementById("ec2-unreachable-msg");
  const metadataList = document.getElementById("metadata-list");
  const metaInstanceId = document.getElementById("meta-instance-id");
  const metaInstanceType = document.getElementById("meta-instance-type");
  const metaAz = document.getElementById("meta-az");
  const metaPublicIp = document.getElementById("meta-public-ip");
  const metaPrivateIp = document.getElementById("meta-private-ip");

  const refreshMetricsBtn = document.getElementById("refresh-metrics-btn");
  const startStressBtn = document.getElementById("start-stress-btn");
  const stopStressBtn = document.getElementById("stop-stress-btn");
  const stressDurationInput = document.getElementById("stress-duration");
  const durationVal = document.getElementById("duration-val");
  const stressCountdown = document.getElementById("stress-countdown");
  const stressStatusPanel = document.getElementById("stress-status-panel");
  const stressCardElem = document.getElementById("stress-card-elem");

  const envVarsList = document.getElementById("env-vars-list");

  // Stepper Elements
  const stepBtns = document.querySelectorAll(".step-btn");
  const stepPanels = document.querySelectorAll(".guide-step-panel");
  const prevStepBtn = document.getElementById("prev-step-btn");
  const nextStepBtn = document.getElementById("next-step-btn");
  let currentStep = 1;

  // Constants
  const CIRCLE_CIRCUMFERENCE = 377; // 2 * PI * r (r=60)

  // 1. Helper: Format bytes to GB
  function formatBytesToGB(bytes) {
    return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB";
  }

  // 2. Helper: Format uptime
  function formatUptime(seconds) {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    return [
      hrs.toString().padStart(2, "0"),
      mins.toString().padStart(2, "0"),
      secs.toString().padStart(2, "0"),
    ].join(":");
  }

  // 3. Update Circular Gauges
  function setGaugeValue(element, textElement, percent) {
    const roundedPercent = Math.round(percent);
    textElement.textContent = roundedPercent;

    // Offset calculation
    const offset =
      CIRCLE_CIRCUMFERENCE - (CIRCLE_CIRCUMFERENCE * roundedPercent) / 100;
    element.style.strokeDashoffset = offset;

    // Change color based on severity
    if (roundedPercent > 80) {
      element.style.stroke = "var(--color-danger)";
    } else if (roundedPercent > 50) {
      element.style.stroke = "var(--color-warning)";
    } else {
      element.style.stroke = "var(--accent-cyan)";
    }
  }

  // 4. Fetch System Diagnostics and EC2 Metadata
  async function fetchDiagnostics() {
    try {
      refreshMetricsBtn.classList.add("spinning");
      const response = await fetch("/api/info");
      if (!response.ok) throw new Error("API unreachable");
      const data = await response.json();

      // Update gauges
      const cpuUsage =
        data.system.cpuUsage !== undefined
          ? data.system.cpuUsage
          : (data.system.loadAverage[0] * 100) / data.system.cpuCores;
      setGaugeValue(cpuProgress, cpuVal, Math.min(100, Math.max(0, cpuUsage)));

      const memPercent =
        (data.system.usedMemory / data.system.totalMemory) * 100;
      setGaugeValue(memProgress, memVal, memPercent);

      // Memory detail labels
      memDetails.textContent = `${formatBytesToGB(data.system.usedMemory)} / ${formatBytesToGB(data.system.totalMemory)}`;
      systemUptime.textContent = formatUptime(data.system.uptime);
      systemOs.textContent = `${data.system.platform} (${data.system.architecture})`;

      // AWS EC2 Check
      if (data.ec2 && data.ec2.isEC2) {
        envBadge.className = "header-badge aws";
        envBadgeText.textContent = "AWS EC2 Instance";

        // Show EC2 metadata fields
        ec2UnreachableMsg.classList.add("hidden");
        metadataList.classList.remove("hidden");

        metaInstanceId.textContent = data.ec2.instanceId || "N/A";
        metaInstanceType.textContent = data.ec2.instanceType || "N/A";
        metaAz.textContent = data.ec2.availabilityZone || "N/A";
        metaPublicIp.textContent = data.ec2.publicIpv4 || "N/A";
        metaPrivateIp.textContent = data.ec2.localIpv4 || "N/A";
      } else {
        envBadge.className = "header-badge local";
        envBadgeText.textContent = "Local Environment";

        // Hide EC2 metadata and show fallback warning
        ec2UnreachableMsg.classList.remove("hidden");
        metadataList.classList.add("hidden");
      }
    } catch (err) {
      console.error("Error fetching server diagnostics:", err);
    } finally {
      setTimeout(() => refreshMetricsBtn.classList.remove("spinning"), 500);
    }
  }

  // 5. Fetch Environment variables
  async function fetchEnvVars() {
    try {
      const response = await fetch("/api/env");
      if (!response.ok) throw new Error("API unreachable");
      const data = await response.json();

      const envKeys = Object.keys(data.env);
      if (envKeys.length === 0) {
        envVarsList.innerHTML =
          '<div class="empty-env">No whitelisted custom variables detected.</div>';
        return;
      }

      envVarsList.innerHTML = envKeys
        .map(
          (key) => `
        <div class="env-item">
          <span class="env-name">${key}</span>
          <span class="env-val-text">${data.env[key]}</span>
        </div>
      `,
        )
        .join("");
    } catch (err) {
      console.error("Error fetching environment variables:", err);
    }
  }

  // 6. Trigger CPU Stress Test
  let countdownInterval = null;

  async function triggerStress() {
    const duration = parseInt(stressDurationInput.value) || 10;
    try {
      startStressBtn.classList.add("hidden");
      stopStressBtn.classList.remove("hidden");
      stressStatusPanel.classList.remove("hidden");
      stressCardElem.classList.add("stress-active-card");

      const response = await fetch("/api/stress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ duration }),
      });

      if (!response.ok) {
        const data = await response.json();
        alert(data.error || "Failed to start stress test");
        resetStressUI();
        return;
      }

      // Start client side timer countdown
      let remaining = duration;
      stressCountdown.textContent = remaining;

      countdownInterval = setInterval(() => {
        remaining -= 1;
        stressCountdown.textContent = remaining;

        // Poll backend metrics while stress testing
        fetchDiagnostics();

        if (remaining <= 0) {
          clearInterval(countdownInterval);
          resetStressUI();
          // Final diagnostics refresh after cooling down
          setTimeout(fetchDiagnostics, 1000);
        }
      }, 1000);
    } catch (err) {
      console.error("Stress test execution failed:", err);
      resetStressUI();
    }
  }

  async function stopStress() {
    try {
      const response = await fetch("/api/stress/stop", { method: "POST" });
      if (response.ok) {
        resetStressUI();
        fetchDiagnostics();
      }
    } catch (err) {
      console.error("Failed to abort stress test:", err);
    }
  }

  function resetStressUI() {
    if (countdownInterval) clearInterval(countdownInterval);
    startStressBtn.classList.remove("hidden");
    stopStressBtn.classList.add("hidden");
    stressStatusPanel.classList.add("hidden");
    stressCardElem.classList.remove("stress-active-card");
  }

  // 7. Stepper Navigation Controller
  function updateStepUI() {
    // Buttons
    stepBtns.forEach((btn) => {
      const stepNum = parseInt(btn.getAttribute("data-step"));
      if (stepNum === currentStep) {
        btn.classList.add("active");
      } else {
        btn.classList.remove("active");
      }
    });

    // Content panels
    stepPanels.forEach((panel) => {
      const stepId = panel.getAttribute("id");
      if (stepId === `step-${currentStep}-content`) {
        panel.classList.add("active");
      } else {
        panel.classList.remove("active");
      }
    });

    // Prev / Next button states
    prevStepBtn.disabled = currentStep === 1;
    nextStepBtn.innerHTML =
      currentStep === 6
        ? 'Finish Guide <i data-lucide="check"></i>'
        : 'Next Step <i data-lucide="arrow-right"></i>';

    // Reinitialize icons in new content if needed
    lucide.createIcons();
  }

  // Event Listeners for Stepper
  stepBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      currentStep = parseInt(btn.getAttribute("data-step"));
      updateStepUI();
    });
  });

  prevStepBtn.addEventListener("click", () => {
    if (currentStep > 1) {
      currentStep -= 1;
      updateStepUI();
    }
  });

  nextStepBtn.addEventListener("click", () => {
    if (currentStep < 6) {
      currentStep += 1;
      updateStepUI();
    } else {
      // Finished
      alert("You've completed the guide! Ready to push and deploy to AWS EC2.");
    }
  });

  // Slider interaction
  stressDurationInput.addEventListener("input", (e) => {
    durationVal.textContent = e.target.value;
  });

  // Copy-on-click functionality for public IP/Instance details
  document.addEventListener("click", (e) => {
    if (e.target.classList.contains("copyable")) {
      const textToCopy = e.target.textContent.replace(" 📋", "").trim();
      navigator.clipboard
        .writeText(textToCopy)
        .then(() => {
          const original = e.target.innerHTML;
          e.target.style.color = "var(--color-success)";
          e.target.textContent = "Copied!";
          setTimeout(() => {
            e.target.style.color = "";
            e.target.innerHTML = original;
          }, 1500);
        })
        .catch((err) => console.error("Failed to copy text:", err));
    }
  });

  // Event hookups
  refreshMetricsBtn.addEventListener("click", fetchDiagnostics);
  startStressBtn.addEventListener("click", triggerStress);
  stopStressBtn.addEventListener("click", stopStress);

  // Initial loads
  fetchDiagnostics();
  fetchEnvVars();

  // Scheduled updates (every 3 seconds)
  setInterval(fetchDiagnostics, 3000);
});
