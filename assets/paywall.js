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
      var salesOn = Boolean(data.salesEnabled);
      document.querySelectorAll("[data-buy]").forEach(function (node) {
        node.hidden = !salesOn;
        node.querySelectorAll("button, input[name='consent']").forEach(function (control) {
          control.disabled = !salesOn;
        });
      });
      document.querySelectorAll("[data-coming-soon]").forEach(function (node) {
        node.hidden = salesOn;
      });
    })
    .catch(function () {});
})();
