// Marks every copy of the site that is NOT the public site as a test site:
// adds "DEV – " to the browser tab title and a red banner at the top of the page.
// Public site = the Live branch on Cloudflare, at the club's domain (or its original
// workers.dev address). Everything else counts as a test site: the dev preview
// (dev-khcc-pilot…workers.dev), other branch previews, and local copies (localhost
// or a file opened straight from disk).
(function () {
  const LIVE_HOST = "keymerandhassockscc.co.uk";
  const OLD_LIVE_HOST = "khcc-pilot.toggle-envies-3b.workers.dev";
  const host = location.hostname;

  const isTestSite =
    location.protocol === "file:" ||
    host === "localhost" || host === "127.0.0.1" ||
    (host.endsWith(".workers.dev") && host !== OLD_LIVE_HOST);

  // Read by other scripts (e.g. the registration form picks its Turnstile key from it).
  window.KHCC_TEST_SITE = isTestSite;

  if (!isTestSite) return;

  document.title = "DEV – " + document.title;
  document.documentElement.classList.add("is-test-site");

  function addBanner() {
    const banner = document.createElement("div");
    banner.className = "test-site-banner";
    banner.setAttribute("role", "note");
    banner.innerHTML =
      "<strong>TEST SITE – do not enter real details.</strong> " +
      'The real club website is <a href="https://' + LIVE_HOST + '/">' + LIVE_HOST + "</a>.";
    document.body.prepend(banner);
  }

  if (document.body) addBanner();
  else document.addEventListener("DOMContentLoaded", addBanner);
})();
