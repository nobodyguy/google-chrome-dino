import { Progressor } from '@hangtime/grip-connect';
import { PullDetector } from './pullDetector';

// Progressor Control Variables
let progressor = null;
let currentWeight = 0;
let jumpThreshold = 5;
const pullDetector = new PullDetector();
let isProgressorConnected = false;
let panelExpanded = false;
let isInitialized = false;

// Measurement start-up and recovery
const GATT_ATTEMPTS = 4;
const GATT_RETRY_DELAY_MS = 250;
const NO_DATA_TIMEOUT_MS = 2000;
let lastSampleTime = 0;
let watchdogTimer = null;
let restartingMeasurement = false;

// UI Control Functions
function togglePanel() {
  const panel = document.getElementById("controlPanel");
  const overlay = document.getElementById("overlay");

  if (!panel || !overlay) {
    console.error('Panel or overlay elements not found');
    return;
  }

  panelExpanded = !panelExpanded;

  if (panelExpanded) {
    panel.classList.add("expanded");
    overlay.classList.add("active");
  } else {
    panel.classList.remove("expanded");
    overlay.classList.remove("active");
  }
}

function closePanel() {
  if (panelExpanded) {
    togglePanel();
  }
}

function updateMiniStatus(status, weight) {
  const miniStatus = document.getElementById("miniStatus");
  const miniWeight = document.getElementById("miniWeight");
  const controlMini = document.getElementById("controlMini");

  if (!miniStatus || !miniWeight || !controlMini) {
    console.error('Mini status elements not found');
    return;
  }

  setText(miniStatus, status.toUpperCase());
  setText(miniWeight, weight + "kg");
  controlMini.classList.toggle("connected", status === "connected");
  controlMini.classList.toggle("connecting", status === "connecting");
}

// Writes only when the text changes: an unchanged value then costs the page nothing
function setText(element, text) {
  if (element.textContent !== text) {
    element.textContent = text;
  }
}

function updateConnectionStatus(status) {
  const statusElement = document.getElementById("connectionStatus");
  const connectBtn = document.getElementById("connectBtn");
  const tareBtn = document.getElementById("tareBtn");
  const disconnectBtn = document.getElementById("disconnectBtn");

  if (!statusElement) {
    console.error('Status elements not found');
    return;
  }

  switch (status) {
    case "connected":
      statusElement.textContent = "Connected";
      statusElement.className = "status-value connected";
      if (connectBtn) connectBtn.disabled = true;
      if (tareBtn) tareBtn.disabled = false;
      if (disconnectBtn) disconnectBtn.disabled = false;
      isProgressorConnected = true;
      updateMiniStatus("connected", currentWeight.toFixed(1));
      break;
    case "connecting":
      statusElement.textContent = "Connecting...";
      statusElement.className = "status-value";
      if (connectBtn) connectBtn.disabled = true;
      updateMiniStatus("connecting", "--");
      break;
    case "disconnected":
      statusElement.textContent = "Disconnected";
      statusElement.className = "status-value disconnected";
      if (connectBtn) connectBtn.disabled = false;
      if (tareBtn) tareBtn.disabled = true;
      if (disconnectBtn) disconnectBtn.disabled = true;
      isProgressorConnected = false;
      updateMiniStatus("disconnected", "--");
      break;
  }
}

function updateWeightDisplay(weight) {
  const weightDisplay = document.getElementById("weightDisplay");

  if (!weightDisplay) {
    console.error('Weight display element not found');
    return;
  }

  setText(weightDisplay, `${weight} kg`);

  const kilograms = parseFloat(weight);
  updateMiniStatus(
    isProgressorConnected ? "connected" : "disconnected",
    isNaN(kilograms) ? "--" : kilograms.toFixed(1)
  );

  weightDisplay.classList.toggle("jumping", kilograms >= jumpThreshold);
}

// The Progressor sends about 80 samples a second, more than the screen shows. Each one used to
// rewrite the panel's text and classes while the game was drawing; now only the latest sample is
// shown, once per frame.
let weightFrame = 0;
let latestWeight = "--";

function scheduleWeightDisplay(weight) {
  latestWeight = weight;
  if (!weightFrame) {
    weightFrame = requestAnimationFrame(() => {
      weightFrame = 0;
      updateWeightDisplay(latestWeight);
    });
  }
}

function cancelWeightDisplay() {
  cancelAnimationFrame(weightFrame);
  weightFrame = 0;
}

function lipoVoltageToPercent(millivolts) {
  const volts = millivolts / 1000;

  if (volts >= 4.20) return 100;
  if (volts >= 4.15) return 95;
  if (volts >= 4.11) return 90;
  if (volts >= 4.08) return 85;
  if (volts >= 4.02) return 80;
  if (volts >= 3.98) return 75;
  if (volts >= 3.95) return 70;
  if (volts >= 3.91) return 65;
  if (volts >= 3.87) return 60;
  if (volts >= 3.85) return 55;
  if (volts >= 3.84) return 50;
  if (volts >= 3.82) return 45;
  if (volts >= 3.80) return 40;
  if (volts >= 3.79) return 35;
  if (volts >= 3.77) return 30;
  if (volts >= 3.75) return 25;
  if (volts >= 3.73) return 20;
  if (volts >= 3.71) return 15;
  if (volts >= 3.69) return 10;
  if (volts >= 3.61) return 5;
  if (volts >= 3.50) return 1;
  return 0;
}

// Android runs one Bluetooth (GATT) operation at a time, so an operation started while another
// is in flight fails. Retrying after a short pause gets it through.
async function withRetry(device, label, action) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (attempt >= GATT_ATTEMPTS || !device.isConnected()) {
        throw error;
      }
      console.warn(`${label} failed (attempt ${attempt}/${GATT_ATTEMPTS}), retrying:`, error.message);
      await new Promise((resolve) => setTimeout(resolve, GATT_RETRY_DELAY_MS));
    }
  }
}

// grip-connect 0.8 starts notifications without waiting for them and calls our success callback
// right away, so on Android the commands we send next fail while that operation is in flight.
// Waiting for notifications here fixes it: Chrome queues this call behind the pending one.
function enableNotifications(device) {
  const rx = device.services
    .find((service) => service.id === "progressor")
    ?.characteristics.find((characteristic) => characteristic.id === "rx")?.characteristic;
  if (!rx) {
    throw new Error("Progressor notify characteristic not found");
  }
  return withRetry(device, "Enable notifications", () => rx.startNotifications());
}

async function startStream(device) {
  console.log('Starting stream...');
  await withRetry(device, "Start stream", () => device.stream());
  lastSampleTime = Date.now();
}

function stopWatchdog() {
  clearInterval(watchdogTimer);
  watchdogTimer = null;
}

// Restarts the measurement when no data arrives although the Progressor is still connected
function startWatchdog(device) {
  stopWatchdog();
  watchdogTimer = setInterval(async () => {
    // grip-connect keeps every sample (about 80 a second) for its export functions, which this
    // game never uses. Left alone, that list grows for as long as the game runs.
    if (Array.isArray(device.downloadPackets)) {
      device.downloadPackets.length = 0;
    }

    if (restartingMeasurement || !device.isConnected() || Date.now() - lastSampleTime < NO_DATA_TIMEOUT_MS) {
      return;
    }
    console.warn(`No data from Progressor for ${NO_DATA_TIMEOUT_MS} ms, restarting measurement`);
    restartingMeasurement = true;
    try {
      await enableNotifications(device);
      await startStream(device);
    } catch (error) {
      console.error('Restarting measurement failed:', error);
    } finally {
      restartingMeasurement = false;
      lastSampleTime = Date.now();
    }
  }, 1000);
}

function onConnectionLost() {
  console.warn('Progressor connection lost');
  disconnectProgressor();
}

async function connectProgressor() {
  try {
    console.log('Attempting to connect to Progressor...');
    updateConnectionStatus("connecting");
    progressor = new Progressor();

    await progressor.connect(
      async () => {
        console.log('Progressor connected successfully');
        const device = progressor;
        device.bluetooth.addEventListener("gattserverdisconnected", onConnectionLost);
        updateConnectionStatus("connected");
        pullDetector.reset();

        device.notify((massData) => {
          lastSampleTime = Date.now();
          currentWeight = parseFloat(massData.massTotal);
          //console.log('Weight received:', currentWeight, 'kg');
          scheduleWeightDisplay(massData.massTotal);

          // Only a new pull jumps: holding stays one jump, release and pull again to double jump
          if (pullDetector.update(currentWeight, jumpThreshold)) {
            console.log('Triggering jump - weight:', currentWeight, 'threshold:', jumpThreshold);
            triggerProgressorJump();
          }
        });

        try {
          await enableNotifications(device);

          // Get battery info
          try {
            const millivolts = await withRetry(device, "Battery", () => device.battery());
            if (millivolts !== undefined) {
              const battery = lipoVoltageToPercent(millivolts);
              const batteryElement = document.getElementById("batteryLevel");
              if (batteryElement) {
                batteryElement.textContent = battery + '%';
              }
              console.log('Battery level:', battery, '%');
            }
          } catch (e) {
            console.error('Error getting battery level:', e);
          }

          console.log('Performing tare...');
          device.tare();
          await startStream(device);
          startWatchdog(device);
        } catch (error) {
          // Without this the app would show "Connected" while no weight ever arrives
          console.error('Starting measurement failed:', error);
          if (device.isConnected()) {
            disconnectProgressor();
            alert("Could not start measuring: " + error.message + " Please connect again.");
          }
        }
      },
      (error) => {
        console.error('Connection failed:', error);
        updateConnectionStatus("disconnected");
        alert("Connection failed: " + error.message);
      }
    );
  } catch (error) {
    console.error('Connection error:', error);
    updateConnectionStatus("disconnected");
    alert("Connection error: " + error.message);
  }
}

async function performTare() {
  if (progressor) {
    console.log('Performing manual tare...');
    await progressor.tare();
  } else {
    console.error('Progressor not connected');
  }
}

function disconnectProgressor() {
  stopWatchdog();
  if (progressor) {
    progressor.bluetooth?.removeEventListener("gattserverdisconnected", onConnectionLost);
    console.log('Disconnecting Progressor...');
    progressor.disconnect();
    progressor = null;
  }
  updateConnectionStatus("disconnected");
  cancelWeightDisplay();
  updateWeightDisplay("--");
  const batteryElement = document.getElementById("batteryLevel");
  if (batteryElement) {
    batteryElement.textContent = "--";
  }
}

function triggerProgressorJump() {
  console.log('Triggering dino jump from Progressor');
  if (document.ontouchstart) {
    document.ontouchstart();
  }
}

function bindEventHandlers() {
  console.log('Binding event handlers...');

  // Threshold input handler
  const thresholdInput = document.getElementById("thresholdInput");
  if (thresholdInput) {
    thresholdInput.addEventListener("input", (e) => {
      jumpThreshold = parseFloat(e.target.value) || 5;
      console.log('Jump threshold updated to:', jumpThreshold, 'kg');
    });
  }

  // Panel toggle handlers
  const controlMini = document.getElementById("controlMini");
  if (controlMini) {
    controlMini.addEventListener("click", () => {
      console.log('Control mini clicked');
      togglePanel();
    });
  }

  const panelHandle = document.getElementById("panelHandle");
  if (panelHandle) {
    panelHandle.addEventListener("click", () => {
      console.log('Panel handle clicked');
      togglePanel();
    });
  }

  const overlay = document.getElementById("overlay");
  if (overlay) {
    overlay.addEventListener("click", () => {
      console.log('Overlay clicked');
      closePanel();
    });
  }

  // Button handlers
  const connectBtn = document.getElementById("connectBtn");
  if (connectBtn) {
    connectBtn.addEventListener("click", () => {
      console.log('Connect button clicked');
      connectProgressor();
    });
  }

  const tareBtn = document.getElementById("tareBtn");
  if (tareBtn) {
    tareBtn.addEventListener("click", () => {
      console.log('Tare button clicked');
      performTare();
    });
  }

  const disconnectBtn = document.getElementById("disconnectBtn");
  if (disconnectBtn) {
    disconnectBtn.addEventListener("click", () => {
      console.log('Disconnect button clicked');
      disconnectProgressor();
    });
  }

  console.log('Event handlers bound successfully');
}

function detectWebBTSupport() {
  // Check if Web Bluetooth is supported
  if (!('bluetooth' in navigator)) {
    const warningMessage = document.createElement('div');
    warningMessage.innerHTML = `
    This game requires Web Bluetooth, which is not supported in your browser.
    If you are using iOS, please open this page using the
    <a href="https://apps.apple.com/us/app/bluefy-web-ble-browser/id1492822055" target="_blank" rel="noopener noreferrer">Bluefy app</a>.
  `;
    warningMessage.style.position = 'fixed';
    warningMessage.style.top = '0';
    warningMessage.style.left = '0';
    warningMessage.style.right = '0';
    warningMessage.style.backgroundColor = '#ffcc00';
    warningMessage.style.color = '#000';
    warningMessage.style.padding = '16px';
    warningMessage.style.zIndex = '9999';
    warningMessage.style.textAlign = 'center';
    warningMessage.style.fontSize = '16px';

    // Style the link
    const link = warningMessage.querySelector('a');
    link.style.color = '#000';
    link.style.textDecoration = 'underline';
    link.style.fontWeight = 'bold';

    document.body.appendChild(warningMessage);
  }

}

export function initBtScaleControl() {
  if (isInitialized) {
    return;
  }

  console.log('Initializing BT Scale Control...');

  // Check if Web Bluetooth is supported
  detectWebBTSupport();

  // Check if DOM is already loaded
  if (document.readyState === 'loading') {
    document.addEventListener("DOMContentLoaded", () => {
      console.log('DOM loaded, binding handlers...');
      bindEventHandlers();
      // Initialize UI
      updateConnectionStatus("disconnected");
      updateMiniStatus("disconnected", "--");
    });
  } else {
    // DOM is already loaded
    console.log('DOM already loaded, binding handlers immediately...');
    bindEventHandlers();
    // Initialize UI
    updateConnectionStatus("disconnected");
    updateMiniStatus("disconnected", "--");
  }

  isInitialized = true;
}