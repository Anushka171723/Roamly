// Listing page booking form. Dates stay as YYYY-MM-DD strings (no Date parsing,
// so the browser timezone never shifts them). Prices come from the server quote.
(() => {
  const checkInInput = document.getElementById("checkIn");
  const checkOutInput = document.getElementById("checkOut");
  const box = document.getElementById("quoteBox");
  if (!checkInInput || !checkOutInput || !box) return;

  function nextDay(dateStr) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    return next.toISOString().slice(0, 10);
  }

  function formatPaise(paise) {
    const rupees = Math.floor(paise / 100);
    const rest = paise % 100;
    return "₹" + rupees.toLocaleString("en-IN") + (rest ? "." + String(rest).padStart(2, "0") : "");
  }

  function line(label, value) {
    const row = document.createElement("div");
    row.className = "price-line";
    const a = document.createElement("span");
    a.textContent = label;
    const b = document.createElement("span");
    b.textContent = value;
    row.append(a, b);
    return row;
  }

  function showNotice(text) {
    box.replaceChildren();
    const p = document.createElement("p");
    p.className = "booking-notice";
    p.textContent = text;
    box.append(p);
  }

  async function refreshQuote() {
    const checkIn = checkInInput.value;
    const checkOut = checkOutInput.value;
    const guests = (document.querySelector('select[name="guests"]') || {}).value || "1";
    if (!checkIn || !checkOut || checkOut <= checkIn) return;
    const url = `${box.dataset.quoteUrl}?checkIn=${checkIn}&checkOut=${checkOut}&guests=${guests}`;
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      const data = await res.json();
      if (!res.ok) return showNotice(data.error || "Price shown at checkout.");
      const q = data.quote;
      box.replaceChildren(
        line(`${q.nights} ${q.nights === 1 ? "night" : "nights"}`, formatPaise(q.nightlySubtotalPaise)),
        ...(q.lengthDiscountPaise ? [line("Length-of-stay discount", "-" + formatPaise(q.lengthDiscountPaise))] : []),
        line("Cleaning fee", formatPaise(q.cleaningFeePaise)),
        line("Service fee", formatPaise(q.serviceFeePaise)),
        line(`Taxes (illustrative ${q.taxRateBps / 100}%)`, formatPaise(q.taxPaise)),
        line("Total", formatPaise(q.totalPaise))
      );
      box.lastChild.classList.add("total");
    } catch (e) {
      showNotice("Price shown at checkout.");
    }
  }

  checkInInput.addEventListener("change", () => {
    if (!checkInInput.value) return;
    const minOut = nextDay(checkInInput.value);
    checkOutInput.min = minOut;
    if (!checkOutInput.value || checkOutInput.value <= checkInInput.value) checkOutInput.value = minOut;
    refreshQuote();
  });
  checkOutInput.addEventListener("change", refreshQuote);
  const guestSelect = document.querySelector('select[name="guests"]');
  if (guestSelect) guestSelect.addEventListener("change", refreshQuote);
})();
