(function () {
  "use strict";

  var BOOK_HASH = "#eventflow-book";

  function getTodayLocalYmd() {
    var now = new Date();
    var y = now.getFullYear();
    var m = String(now.getMonth() + 1).padStart(2, "0");
    var d = String(now.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function shouldOpenFromHash(hash) {
    return String(hash || "").trim().toLowerCase() === BOOK_HASH;
  }

  function formatPackageTitle(productTitle, variantTitle) {
    var base = String(productTitle || "").trim();
    var variant = String(variantTitle || "").trim();
    if (!variant || variant === "Default Title") {
      return base;
    }
    return base ? base + " \u2014 " + variant : variant;
  }

  function findVariantInfo(variantsData, variantId) {
    if (!variantsData || !Array.isArray(variantsData.variants)) {
      return null;
    }
    var targetId = String(variantId || "").trim();
    if (!targetId) return null;
    for (var i = 0; i < variantsData.variants.length; i++) {
      var item = variantsData.variants[i];
      if (item && String(item.id) === targetId) {
        return item;
      }
    }
    return null;
  }

  function validateBookingFields(fields, options) {
    var opts = options || {};
    var requirePhone = Boolean(opts.requirePhone);
    var todayYmd = opts.todayYmd || getTodayLocalYmd();

    var fullName = String((fields && fields.fullName) || "").trim();
    var email = String((fields && fields.email) || "").trim();
    var phone = String((fields && fields.phone) || "").trim();
    var eventType = String((fields && fields.eventType) || "").trim();
    var eventDate = String((fields && fields.eventDate) || "").trim();
    var eventLocation = String((fields && fields.eventLocation) || "").trim();
    var guestsRaw = String((fields && fields.guestsRaw) || "").trim();

    var errors = {};
    var valid = true;

    if (!fullName) {
      errors.full_name = "Please enter your full name.";
      valid = false;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.email =
        "Please enter a valid email address so we can send confirmation.";
      valid = false;
    }
    if (requirePhone && !phone) {
      errors.phone =
        "Please enter a phone number so our team can reach you.";
      valid = false;
    }
    if (!eventType) {
      errors.event_type = "Please choose your event type.";
      valid = false;
    }
    if (!eventDate || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
      errors.event_date = "Please pick an event date.";
      valid = false;
    } else if (eventDate < todayYmd) {
      errors.event_date = "Please choose today or a future event date.";
      valid = false;
    }
    if (!eventLocation) {
      errors.event_location = "Please enter your venue or city.";
      valid = false;
    }
    var guestsNum = Number.parseInt(guestsRaw, 10);
    if (!/^\d+$/.test(guestsRaw) || !Number.isInteger(guestsNum) || guestsNum < 1) {
      errors.guests = "Please enter at least 1 guest.";
      valid = false;
    }

    return {
      valid: valid,
      errors: errors,
      guestsNum: Number.isInteger(guestsNum) ? guestsNum : 0,
    };
  }

  function buildBookingProperties(fields) {
    return {
      "Event Type": String((fields && fields.eventType) || "").trim(),
      "Event Date": String((fields && fields.eventDate) || "").trim(),
      "Event Location": String((fields && fields.eventLocation) || "").trim(),
      Guests: String(fields && fields.guestsNum),
      _eventflow: "1",
      _ef_version: "1",
      _ef_name: String((fields && fields.fullName) || "").trim(),
      _ef_email: String((fields && fields.email) || "").trim(),
      _ef_phone: String((fields && fields.phone) || "").trim(),
      _ef_start_time: String((fields && fields.startTime) || "").trim(),
      _ef_requirements: String((fields && fields.requirements) || "").trim(),
    };
  }

  function buildCartRedirectUrl(root, redirectTarget) {
    var base = String(root || "/");
    if (!base.endsWith("/")) base += "/";
    return base + (redirectTarget === "checkout" ? "checkout" : "cart");
  }

  function resolveVariantId(initialVariantId) {
    try {
      var urlParams = new URLSearchParams(window.location.search);
      var fromUrl = urlParams.get("variant");
      if (fromUrl && /^\d+$/.test(fromUrl)) {
        return fromUrl;
      }
    } catch (err) {
      void err;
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

  function parseVariantsData(container) {
    var script = container.querySelector("[data-ef-variants]");
    if (!script) return null;
    try {
      return JSON.parse(script.textContent || "");
    } catch (err) {
      void err;
      return null;
    }
  }

  function lockBodyScroll() {
    document.documentElement.classList.add("ef-scroll-locked");
    if (document.body) {
      document.body.classList.add("ef-scroll-locked");
    }
  }

  function unlockBodyScrollIfNoneOpen() {
    var openDialogs = document.querySelectorAll(
      "[data-ef-dialog][open], [data-ef-dialog].ef-dialog--fallback-open",
    );
    if (openDialogs.length === 0) {
      document.documentElement.classList.remove("ef-scroll-locked");
      if (document.body) {
        document.body.classList.remove("ef-scroll-locked");
      }
    }
  }

  function getFocusableElements(container) {
    if (!container) return [];
    var selector = [
      "a[href]",
      "button:not([disabled])",
      'input:not([disabled]):not([type="hidden"])',
      "select:not([disabled])",
      "textarea:not([disabled])",
      '[tabindex]:not([tabindex="-1"])',
    ].join(", ");
    var nodes = container.querySelectorAll(selector);
    var result = [];
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (
        !el.hasAttribute("hidden") &&
        el.getAttribute("aria-hidden") !== "true" &&
        (el.offsetWidth > 0 || el.offsetHeight > 0 || el.getClientRects().length > 0)
      ) {
        result.push(el);
      }
    }
    return result;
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

  var widgetRegistry = [];
  var globalListenersBound = false;
  var initialHashHandled = false;

  function isAnyBookingDialogOpen() {
    if (typeof document === "undefined") return false;
    return (
      document.querySelectorAll(
        "[data-ef-dialog][open], [data-ef-dialog].ef-dialog--fallback-open",
      ).length > 0
    );
  }

  function resolvePreferredWidgetIndex(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return -1;
    for (var i = 0; i < entries.length; i++) {
      if (entries[i] && entries[i].role === "section") {
        return i;
      }
    }
    return 0;
  }

  function openPreferredBookingWidget(triggerEl) {
    if (isAnyBookingDialogOpen()) {
      return false;
    }
    var active = [];
    for (var i = 0; i < widgetRegistry.length; i++) {
      var entry = widgetRegistry[i];
      if (entry && entry.container && document.contains(entry.container)) {
        active.push(entry);
      }
    }
    var preferredIdx = resolvePreferredWidgetIndex(active);
    if (preferredIdx >= 0 && active[preferredIdx]) {
      active[preferredIdx].open(triggerEl);
      return true;
    }
    return false;
  }

  function bindGlobalOpenerListeners() {
    if (globalListenersBound) return;
    globalListenersBound = true;

    document.addEventListener("click", function (event) {
      var target = event.target;
      if (!target || typeof target.closest !== "function") return;

      var floatingTrigger = target.closest("[data-ef-floating-trigger]");
      if (floatingTrigger) {
        event.preventDefault();
        openPreferredBookingWidget(floatingTrigger);
        return;
      }

      var customOpener = target.closest("[data-eventflow-open]");
      if (customOpener) {
        event.preventDefault();
        openPreferredBookingWidget(customOpener);
        return;
      }

      var hashLink = target.closest('a[href*="' + BOOK_HASH + '"]');
      if (hashLink) {
        var href = hashLink.getAttribute("href") || "";
        var isSamePageHash =
          href === BOOK_HASH ||
          (hashLink.pathname === window.location.pathname &&
            String(hashLink.hash || "").toLowerCase() === BOOK_HASH);
        if (isSamePageHash) {
          event.preventDefault();
          openPreferredBookingWidget(hashLink);
        }
      }
    });

    window.addEventListener("hashchange", function () {
      if (shouldOpenFromHash(window.location.hash)) {
        openPreferredBookingWidget(null);
      }
    });
  }

  function initBookingWidget(container) {
    if (container.dataset.efInitialized === "1") return;
    container.dataset.efInitialized = "1";

    var displayMode = container.dataset.displayMode || "popup";
    var role = container.dataset.efRole || "section";
    var usePageProduct = container.dataset.usePageProduct !== "false";
    var form = container.querySelector("form.ef-booking-form");
    var submitBtn = container.querySelector("[data-ef-submit]");
    var submitLabel = container.querySelector("[data-ef-submit-label]");
    var openerBtn = container.querySelector("[data-ef-opener]");
    var floatingBtn = container.querySelector("[data-ef-floating-trigger]");
    var dialog = container.querySelector("[data-ef-dialog]");
    var dialogBody = container.querySelector("[data-ef-dialog-body]");
    var closeBtn = container.querySelector("[data-ef-close]");
    var packageTitleEl = container.querySelector("[data-ef-package-title]");
    var packagePriceEl = container.querySelector("[data-ef-price]");
    var variantsData = parseVariantsData(container);

    var initialVariantId = container.dataset.initialVariantId || "";
    var requirePhone = container.dataset.requirePhone === "true";
    var redirectTarget = container.dataset.redirectTarget || "cart";
    var isSubmitting = false;
    var lastTriggerEl = null;
    var backdropMouseDown = false;

    if (!form || !submitBtn) return;

    var currentVariantId = usePageProduct
      ? resolveVariantId(initialVariantId)
      : initialVariantId;

    function syncVariantDisplay() {
      currentVariantId = usePageProduct
        ? resolveVariantId(currentVariantId || initialVariantId)
        : initialVariantId;
      if (!variantsData) return;
      var matched = findVariantInfo(variantsData, currentVariantId);
      if (!matched) return;
      if (packageTitleEl) {
        packageTitleEl.textContent = formatPackageTitle(
          variantsData.productTitle,
          matched.title,
        );
      }
      if (packagePriceEl && matched.price) {
        packagePriceEl.textContent = matched.price;
      }
    }

    function onDialogClosed() {
      unlockBodyScrollIfNoneOpen();
      if (openerBtn) {
        openerBtn.setAttribute("aria-expanded", "false");
      }
      if (floatingBtn) {
        floatingBtn.setAttribute("aria-expanded", "false");
      }
      var returnTarget =
        lastTriggerEl &&
        typeof lastTriggerEl.focus === "function" &&
        document.contains(lastTriggerEl)
          ? lastTriggerEl
          : openerBtn || floatingBtn;
      if (returnTarget && typeof returnTarget.focus === "function") {
        returnTarget.focus();
      }
      lastTriggerEl = null;
    }

    function closeDialog() {
      if (!dialog) return;
      if (typeof dialog.close === "function" && dialog.open) {
        dialog.close();
      } else if (dialog.classList.contains("ef-dialog--fallback-open")) {
        dialog.removeAttribute("open");
        dialog.classList.remove("ef-dialog--fallback-open");
        onDialogClosed();
      }
    }

    function openDialogOrFocusInline(triggerEl) {
      syncVariantDisplay();

      if (displayMode !== "popup" || !dialog) {
        var card = container.querySelector(".ef-booking-card") || container;
        if (typeof card.scrollIntoView === "function") {
          card.scrollIntoView({ behavior: "smooth", block: "start" });
        }
        var firstInput = form.querySelector("input, select, textarea");
        if (firstInput && typeof firstInput.focus === "function") {
          firstInput.focus({ preventScroll: true });
        }
        return;
      }

      if (dialog.open || dialog.classList.contains("ef-dialog--fallback-open") || isAnyBookingDialogOpen()) {
        return;
      }

      lastTriggerEl =
        triggerEl ||
        openerBtn ||
        floatingBtn ||
        (document.activeElement instanceof HTMLElement ? document.activeElement : null);

      lockBodyScroll();

      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
        dialog.classList.add("ef-dialog--fallback-open");
      }

      if (openerBtn) {
        openerBtn.setAttribute("aria-expanded", "true");
      }
      if (floatingBtn) {
        floatingBtn.setAttribute("aria-expanded", "true");
      }
      if (dialogBody) {
        dialogBody.scrollTop = 0;
      }

      var initialFocusTarget = closeBtn || getFocusableElements(dialog)[0];
      if (initialFocusTarget && typeof initialFocusTarget.focus === "function") {
        initialFocusTarget.focus({ preventScroll: true });
      }
    }

    widgetRegistry.push({
      container: container,
      role: role,
      open: openDialogOrFocusInline,
    });

    if (openerBtn) {
      openerBtn.addEventListener("click", function () {
        openDialogOrFocusInline(openerBtn);
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        closeDialog();
      });
    }

    if (dialog) {
      dialog.addEventListener("close", onDialogClosed);

      dialog.addEventListener("mousedown", function (event) {
        backdropMouseDown = event.target === dialog;
      });

      dialog.addEventListener("click", function (event) {
        if (backdropMouseDown && event.target === dialog) {
          closeDialog();
        }
        backdropMouseDown = false;
      });

      dialog.addEventListener("keydown", function (event) {
        if (
          event.key === "Escape" &&
          dialog.classList.contains("ef-dialog--fallback-open")
        ) {
          event.preventDefault();
          closeDialog();
          return;
        }

        if (event.key !== "Tab") return;
        var focusables = getFocusableElements(dialog);
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        var first = focusables[0];
        var last = focusables[focusables.length - 1];
        if (event.shiftKey) {
          if (document.activeElement === first || !dialog.contains(document.activeElement)) {
            event.preventDefault();
            last.focus();
          }
        } else if (
          document.activeElement === last ||
          !dialog.contains(document.activeElement)
        ) {
          event.preventDefault();
          first.focus();
        }
      });
    }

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

    syncVariantDisplay();

    if (usePageProduct) {
      document.addEventListener("change", function (event) {
        var target = event.target;
        if (target && target.name === "id" && /^\d+$/.test(String(target.value || ""))) {
          currentVariantId = String(target.value);
          syncVariantDisplay();
        } else if (target && typeof target.closest === "function" && target.closest('form[action*="/cart/add"]')) {
          window.setTimeout(syncVariantDisplay, 0);
        }
      });

      if (typeof MutationObserver === "function") {
        var variantInputs = document.querySelectorAll('form[action*="/cart/add"] [name="id"]');
        for (var i = 0; i < variantInputs.length; i++) {
          var observer = new MutationObserver(syncVariantDisplay);
          observer.observe(variantInputs[i], {
            attributes: true,
            attributeFilter: ["value"],
          });
        }
      }
    }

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

      var validation = validateBookingFields(
        {
          fullName: fullName,
          email: email,
          phone: phone,
          eventType: eventType,
          eventDate: eventDate,
          eventLocation: eventLocation,
          guestsRaw: guestsRaw,
        },
        { requirePhone: requirePhone, todayYmd: getTodayLocalYmd() },
      );

      if (!validation.valid) {
        var fieldKeys = Object.keys(validation.errors);
        for (var k = 0; k < fieldKeys.length; k++) {
          setFieldError(container, fieldKeys[k], validation.errors[fieldKeys[k]]);
        }
        showBanner(
          container,
          "Please review the highlighted booking fields before continuing.",
        );
        return;
      }

      var variantId = usePageProduct
        ? resolveVariantId(currentVariantId || initialVariantId)
        : initialVariantId;
      if (!variantId || !/^\d+$/.test(String(variantId))) {
        showBanner(
          container,
          "Unable to determine the selected package variant. Please refresh and try again.",
        );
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

      try {
        var res = await fetch(
          (root.endsWith("/") ? root : root + "/") + "cart/add.js",
          {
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
                  properties: buildBookingProperties({
                    fullName: fullName,
                    email: email,
                    phone: phone,
                    eventType: eventType,
                    eventDate: eventDate,
                    startTime: startTime,
                    eventLocation: eventLocation,
                    guestsNum: validation.guestsNum,
                    requirements: requirements,
                  }),
                },
              ],
            }),
          },
        );

        if (!res.ok) {
          var errBody = null;
          try {
            errBody = await res.json();
          } catch (ignore) {
            void ignore;
            errBody = null;
          }
          var msg =
            (errBody && (errBody.description || errBody.message)) ||
            "Could not add this package to cart. Please try again.";
          throw new Error(msg);
        }

        window.location.assign(buildCartRedirectUrl(root, redirectTarget));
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
    document.documentElement.classList.remove("ef-js-failed");
    unlockBodyScrollIfNoneOpen();
    bindGlobalOpenerListeners();

    var nodes = document.querySelectorAll("[data-eventflow-booking]");
    for (var i = 0; i < nodes.length; i++) {
      initBookingWidget(nodes[i]);
    }

    if (!initialHashHandled && shouldOpenFromHash(window.location.hash)) {
      initialHashHandled = true;
      openPreferredBookingWidget(null);
    }
  }

  if (typeof module === "object" && module !== null && module.exports) {
    module.exports = {
      BOOK_HASH: BOOK_HASH,
      shouldOpenFromHash: shouldOpenFromHash,
      formatPackageTitle: formatPackageTitle,
      findVariantInfo: findVariantInfo,
      validateBookingFields: validateBookingFields,
      buildBookingProperties: buildBookingProperties,
      buildCartRedirectUrl: buildCartRedirectUrl,
      resolvePreferredWidgetIndex: resolvePreferredWidgetIndex,
    };
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initAll);
    } else {
      initAll();
    }

    document.addEventListener("shopify:section:load", initAll);
  }
})();
