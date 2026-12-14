// Razorpay Standard Checkout. The browser never decides the amount and never
// confirms the booking: the server creates the order from the booking snapshot
// and confirms only after verifying the signature and fetching the payment.
(() => {
  const btn = document.getElementById("rzpPay");
  const errorBox = document.getElementById("rzpError");
  if (!btn) return;
  const csrf = document.querySelector('meta[name="csrf-token"]').content;
  const postJson = (url, body) =>
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify(body || {}),
    }).then(async (r) => ({ ok: r.ok, data: await r.json().catch(() => ({})) }));

  btn.addEventListener("click", async () => {
    errorBox.textContent = "";
    btn.disabled = true;
    const order = await postJson(btn.dataset.orderUrl);
    if (!order.ok) {
      errorBox.textContent = order.data.error || "Could not start the payment.";
      btn.disabled = false;
      return;
    }
    const o = order.data;
    const rzp = new Razorpay({
      key: o.keyId,
      amount: o.amount,
      currency: o.currency,
      order_id: o.orderId,
      name: "Roamly",
      description: "Booking " + o.bookingId,
      timeout: o.timeoutSeconds, // close checkout when the hold expires
      handler: async (resp) => {
        const v = await postJson(btn.dataset.verifyUrl, resp);
        if (!v.ok) errorBox.textContent = v.data.error || "Payment could not be verified yet.";
        window.location.href = btn.dataset.bookingUrl;
      },
      modal: { ondismiss: () => { btn.disabled = false; } },
    });
    rzp.on("payment.failed", (resp) => {
      errorBox.textContent = (resp.error && resp.error.description) || "Payment failed.";
      btn.disabled = false;
    });
    rzp.open();
  });
})();
