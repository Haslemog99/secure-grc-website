(function () {
  var forms = document.querySelectorAll("form.paywall-form");
  fetch("/api/csrf", { credentials: "same-origin" })
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) {
      if (!data || !data.csrf) return;
      forms.forEach(function (form) {
        var input = form.querySelector('input[name="csrf"]');
        if (input) input.value = data.csrf;
      });
    })
    .catch(function () {});

  fetch("/api/offer", { credentials: "same-origin" })
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) {
      if (!data) return;
      document.querySelectorAll("[data-price]").forEach(function (node) {
        node.textContent = data.priceLabel || "£29";
      });
      document.querySelectorAll("[data-access]").forEach(function (node) {
        node.textContent = data.accessLabel || "";
      });
      if (!data.salesEnabled) {
        document.querySelectorAll("[data-buy]").forEach(function (node) {
          node.hidden = true;
        });
        document.querySelectorAll("[data-coming-soon]").forEach(function (node) {
          node.hidden = false;
        });
      }
    })
    .catch(function () {});
})();
