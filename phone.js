// Phone site: keep the camera open, every new scan adds a stop. The last two stops form the route.
// Country QR codes may be plain text ("Oslo, Norway") or a link containing ?city=Oslo, Norway
(() => {
  const KEY = "tripStops";
  const fromInput = document.getElementById("fromCity");
  const toInput = document.getElementById("toCity");
  const routeButton = document.getElementById("routeButton");
  const status = document.getElementById("routeStatus");
  const tripEl = document.getElementById("trip");
  const toggle = document.getElementById("scanToggle");
  const clearBtn = document.getElementById("clearTrip");
  const sheet = document.getElementById("sheet");
  let stops = [];
  let scanner = null;
  let lastText = "", lastTime = 0;

  try { stops = JSON.parse(sessionStorage.getItem(KEY) || "[]"); } catch (e) {}
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(stops)); } catch (e) {} };

  function cityFromText(text) {
    text = text.trim();
    try { const c = new URL(text).searchParams.get("city"); if (c) return c.trim(); } catch (e) {}
    return text;
  }

  function renderTrip() {
    tripEl.replaceChildren();
    stops.forEach((s, i) => {
      if (i) { const a = document.createElement("span"); a.className = "arrow"; a.textContent = "→"; tripEl.append(a); }
      const c = document.createElement("span");
      c.className = "chip" + (i === stops.length - 1 ? " last" : "");
      c.textContent = s.split(",")[0];
      tripEl.append(c);
    });
    clearBtn.hidden = stops.length === 0;
  }

  function addStop(city, runRoute = true) {
    if (!city || city === stops[stops.length - 1]) return;
    stops.push(city); save(); renderTrip();
    if (stops.length < 2) {
      status.textContent = "1 stop: " + city + ". Now scan another place on the map.";
      return;
    }
    fromInput.value = stops[stops.length - 2];
    toInput.value = city;
    if (runRoute) routeButton.click();
  }

  async function stopScan() {
    toggle.textContent = "Scan next place"; toggle.classList.remove("on");
    if (scanner) { try { await scanner.stop(); scanner.clear(); } catch (e) {} scanner = null; }
  }

  async function startScan() {
    scanner = new Html5Qrcode("reader");
    toggle.textContent = "Stop camera"; toggle.classList.add("on");
    try {
      await scanner.start({ facingMode: "environment" }, { fps: 10, qrbox: { width: 220, height: 220 } },
        text => {
          const now = Date.now();
          if (text === lastText && now - lastTime < 4000) return; // ignore the same code staying in view
          lastText = text; lastTime = now;
          if (navigator.vibrate) navigator.vibrate(60);
          addStop(cityFromText(text));
        });
    } catch (e) {
      status.textContent = "Camera not available. Allow camera access, or scan with your normal camera app.";
      await stopScan();
    }
  }

  toggle.addEventListener("click", () => scanner ? stopScan() : startScan());
  clearBtn.addEventListener("click", async () => {
    stops = []; save(); renderTrip(); await stopScan(); toggle.textContent = "Start scanning";
    fromInput.value = toInput.value = ""; document.getElementById("routeWeather")?.remove();
    status.textContent = "Scan a country on the paper map. Then scan another one.";
  });
  document.getElementById("grab").addEventListener("click", () => sheet.classList.toggle("closed"));

  // Opened by the normal camera app via a country QR link
  const param = new URLSearchParams(location.search).get("city");
  if (param) history.replaceState(null, "", location.pathname);
  renderTrip();
  if (param) addStop(param.trim());
  else if (stops.length >= 2) { fromInput.value = stops[stops.length - 2]; toInput.value = stops[stops.length - 1]; routeButton.click(); }
})();
