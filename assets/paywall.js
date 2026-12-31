(function () {
  var forms = document.querySelectorAll("form.paywall-form");
  if (!forms.length) return;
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
})();
