// Phone-first flow. Every QR on the paper map is a link: https://YOUR-SITE/?city=Oslo, Norway
// Scan 1 -> remembered on the phone (the "Fra" field). Scan 2 -> the route runs.
(() => {
  const KEY = "firstCity";
  const fromInput = document.getElementById("fromCity");
  const toInput = document.getElementById("toCity");
  const status = document.getElementById("routeStatus");
  const reset = document.getElementById("resetLink");
  const get = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
  const set = v => { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch (e) {} };

  function showFirst(city) {
    fromInput.value = city; toInput.value = "";
    status.textContent = "1 of 2: " + city + ". Now walk to another capital on the map and scan it.";
    reset.hidden = false;
  }

  const params = new URLSearchParams(location.search);
  const city = (params.get("city") || "").trim();
  if (city) {
    history.replaceState(null, "", location.pathname); // so a refresh does not scan again
    const first = get();
    if (!first || first === city) { set(city); showFirst(city); }
    else {
      set(null);
      fromInput.value = first; toInput.value = city;
      document.getElementById("routeButton").click();
      reset.hidden = false;
    }
  } else if (get()) showFirst(get());

  reset.addEventListener("click", e => {
    e.preventDefault(); set(null); fromInput.value = toInput.value = "";
    status.textContent = "Scan a capital on the paper map with your phone camera."; reset.hidden = true;
  });

  // Fallback: scan inside the page (for phones whose camera app does not open links)
  const overlay = document.getElementById("scanOverlay");
  const title = document.getElementById("scanTitle");
  let scanner = null;
  async function stop() { overlay.hidden = true; if (scanner) { try { await scanner.stop(); scanner.clear(); } catch (e) {} scanner = null; } }
  document.querySelectorAll(".scan-btn").forEach(btn => btn.addEventListener("click", async () => {
    overlay.hidden = false; title.textContent = "Point the camera at a QR code";
    scanner = new Html5Qrcode("scanReader");
    try {
      await scanner.start({ facingMode: "environment" }, { fps: 10, qrbox: 240 }, async text => {
        let c = text.trim();
        try { c = new URL(text).searchParams.get("city") || c; } catch (e) {}
        document.getElementById(btn.dataset.target).value = c;
        await stop();
        if (fromInput.value && toInput.value) document.getElementById("routeButton").click();
      });
    } catch (e) { title.textContent = "Camera not available (needs https and permission)."; }
  }));
  document.getElementById("scanCancel").addEventListener("click", stop);
})();
