(function () {
  "use strict";

  function getTodayLocalYmd() {
    var now = new Date();
    var y = now.getFullYear();
    var m = String(now.getMonth() + 1).padStart(2, "0");
    var d = String(now.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function resolveVariantId(initialVariantId) {
    try {
      var urlParams = new URLSearchParams(window.location.search);
      var fromUrl = urlParams.get("variant");
      if (fromUrl && /^\d+$/.test(fromUrl)) {
        return fromUrl;
      }
    } catch (_err) {
      // ignore URL parsing issues
    }

    var variantInputs = document.querySelectorAll('form[action*="/cart/add"] [name="id"]');
    for (var i = 0; i < variantInputs.length; i++) {
      var val = variantInputs[i].value;
      if (val && /^\d+$/.test(String(val))) {
        return String(val);
      }
    }

    return initialVariantId;
  }

  function clearErrors(container) {
    var errNodes = container.querySelectorAll("[data-ef-error]");
    for (var i = 0; i < errNodes.length; i++) {
      errNodes[i].textContent = "";
      errNodes[i].hidden = true;
    }
    var inputs = container.querySelectorAll(".ef-input--error");
    for (var j = 0; j < inputs.length; j++) {
      inputs[j].classList.remove("ef-input--error");
      inputs[j].removeAttribute("aria-invalid");
    }
    var banner = container.querySelector("[data-ef-banner]");
    if (banner) {
      banner.textContent = "";
      banner.hidden = true;
    }
  }

  function setFieldError(container, fieldName, message) {
    var errNode = container.querySelector('[data-ef-error="' + fieldName + '"]');
    if (errNode) {
      errNode.textContent = message;
      errNode.hidden = false;
    }
    var input = container.querySelector('[name="' + fieldName + '"]');
    if (input) {
      input.classList.add("ef-input--error");
      input.setAttribute("aria-invalid", "true");
    }
  }

  function showBanner(container, message) {
    var banner = container.querySelector("[data-ef-banner]");
    if (banner) {
      banner.textContent = message;
      banner.hidden = false;
    }
  }

  function initBookingWidget(container) {
    if (container.dataset.efInitialized === "1") return;
    container.dataset.efInitialized = "1";

    var form = container.querySelector("form.ef-booking-form");
    var submitBtn = container.querySelector("[data-ef-submit]");
    var submitLabel = container.querySelector("[data-ef-submit-label]");
    var initialVariantId = container.dataset.initialVariantId || "";
    var requirePhone = container.dataset.requirePhone === "true";
    var redirectTarget = container.dataset.redirectTarget || "cart";
    var isSubmitting = false;

    if (!form || !submitBtn) return;

    form.addEventListener("input", function (evt) {
      var el = evt.target;
      if (el && el.name && el.classList.contains("ef-input--error")) {
        el.classList.remove("ef-input--error");
        el.removeAttribute("aria-invalid");
        var errNode = container.querySelector('[data-ef-error="' + el.name + '"]');
        if (errNode) {
          errNode.textContent = "";
          errNode.hidden = true;
        }
      }
    });

    var dateInput = form.querySelector('[name="event_date"]');
    if (dateInput) {
      dateInput.min = getTodayLocalYmd();
    }

    var currentVariantId = resolveVariantId(initialVariantId);
    document.addEventListener("change", function (event) {
      var target = event.target;
      if (target && target.name === "id" && /^\d+$/.test(String(target.value || ""))) {
        currentVariantId = String(target.value);
      }
    });

    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (isSubmitting) return;
      clearErrors(container);

      var fullName = String(form.full_name.value || "").trim();
      var email = String(form.email.value || "").trim();
      var phone = String(form.phone.value || "").trim();
      var eventType = String(form.event_type.value || "").trim();
      var eventDate = String(form.event_date.value || "").trim();
      var startTime = form.start_time ? String(form.start_time.value || "").trim() : "";
      var eventLocation = String(form.event_location.value || "").trim();
      var guestsRaw = String(form.guests.value || "").trim();
      var requirements = String(form.additional_requirements.value || "").trim();

      var valid = true;

      if (!fullName) {
        setFieldError(container, "full_name", "Please enter your full name.");
        valid = false;
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setFieldError(container, "email", "Please enter a valid email address so we can send confirmation.");
        valid = false;
      }
      if (requirePhone && !phone) {
        setFieldError(container, "phone", "Please enter a phone number so our team can reach you.");
        valid = false;
      }
      if (!eventType) {
        setFieldError(container, "event_type", "Please choose your event type.");
        valid = false;
      }
      if (!eventDate || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
        setFieldError(container, "event_date", "Please pick an event date.");
        valid = false;
      } else if (eventDate < getTodayLocalYmd()) {
        setFieldError(container, "event_date", "Please choose today or a future event date.");
        valid = false;
      }
      if (!eventLocation) {
        setFieldError(container, "event_location", "Please enter your venue or city.");
        valid = false;
      }
      var guestsNum = Number.parseInt(guestsRaw, 10);
      if (!/^\d+$/.test(guestsRaw) || !Number.isInteger(guestsNum) || guestsNum < 1) {
        setFieldError(container, "guests", "Please enter at least 1 guest.");
        valid = false;
      }

      if (!valid) {
        showBanner(container, "Please review the highlighted booking fields before continuing.");
        return;
      }

      var variantId = resolveVariantId(currentVariantId || initialVariantId);
      if (!variantId || !/^\d+$/.test(String(variantId))) {
        showBanner(container, "Unable to determine the selected package variant. Please refresh and try again.");
        return;
      }

      isSubmitting = true;
      var defaultBtnText = submitLabel ? submitLabel.textContent : submitBtn.textContent;
      submitBtn.disabled = true;
      submitBtn.classList.add("is-loading");
      submitBtn.setAttribute("aria-busy", "true");
      if (submitLabel) {
        submitLabel.textContent = "Adding to cart...";
      } else {
        submitBtn.textContent = "Adding to cart...";
      }

      var root =
        (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || "/";
      if (!root.endsWith("/")) root += "/";

      try {
        var res = await fetch(root + "cart/add.js", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            items: [
              {
                id: Number(variantId),
                quantity: 1,
                properties: {
                  "Event Type": eventType,
                  "Event Date": eventDate,
                  "Event Location": eventLocation,
                  Guests: String(guestsNum),
                  _eventflow: "1",
                  _ef_version: "1",
                  _ef_name: fullName,
                  _ef_email: email,
                  _ef_phone: phone,
                  _ef_start_time: startTime,
                  _ef_requirements: requirements,
                },
              },
            ],
          }),
        });

        if (!res.ok) {
          var errBody = null;
          try {
            errBody = await res.json();
          } catch (_ignore) {
            errBody = null;
          }
          var msg =
            (errBody && (errBody.description || errBody.message)) ||
            "Could not add this package to cart. Please try again.";
          throw new Error(msg);
        }

        window.location.assign(
          root + (redirectTarget === "checkout" ? "checkout" : "cart"),
        );
      } catch (err) {
        showBanner(
          container,
          err && err.message ? err.message : "Could not add this package to cart.",
        );
        isSubmitting = false;
        submitBtn.disabled = false;
        submitBtn.classList.remove("is-loading");
        submitBtn.removeAttribute("aria-busy");
        if (submitLabel) {
          submitLabel.textContent = defaultBtnText;
        } else {
          submitBtn.textContent = defaultBtnText;
        }
      }
    });
  }

  function initAll() {
    var nodes = document.querySelectorAll("[data-eventflow-booking]");
    for (var i = 0; i < nodes.length; i++) {
      initBookingWidget(nodes[i]);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAll);
  } else {
    initAll();
  }

  document.addEventListener("shopify:section:load", initAll);
})();
