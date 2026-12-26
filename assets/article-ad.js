(() => {
  // Only the article template supplies a verified manual In-article unit.
  const { adClient, adSlot } = document.currentScript.dataset;
  const body = document.querySelector("article.article-page > .reader-body");
  if (!body || !/^\d+$/.test(adSlot)) return;

  // Prefer a section break, leaving at least three paragraphs on both sides.
  const paragraphs = [...body.querySelectorAll(":scope > p")].filter(p => p.textContent.trim());
  if (paragraphs.length < 6) return;
  const middle = paragraphs[Math.floor(paragraphs.length / 2)];
  const heading = [...body.querySelectorAll(":scope > h2, :scope > h3")].find(h =>
    (paragraphs[2].compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING) &&
    (h.compareDocumentPosition(paragraphs[paragraphs.length - 3]) & Node.DOCUMENT_POSITION_FOLLOWING)
  );
  const split = heading || middle;
  if (!heading && split.previousElementSibling?.tagName !== "P") return;

  let unit;
  function syncAds() {
    const consent = window.zaraz?.consent;
    if (!consent?.APIReady || consent.getAll().wdAd !== true) {
      // Reload to stop the third-party runtime as well as remove its iframe.
      if (unit) location.reload();
      return;
    }
    if (unit) return;
    unit = document.createElement("ins");
    unit.className = "adsbygoogle";
    unit.style.cssText = "display:block;text-align:center";
    Object.assign(unit.dataset, {
      adClient, adSlot, adLayout: "in-article", adFormat: "fluid", fullWidthResponsive: "false",
    });
    split.before(unit);
    const loader = document.createElement("script");
    loader.async = true;
    loader.crossOrigin = "anonymous";
    loader.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + adClient;
    document.head.append(loader);
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  }

  document.addEventListener("zarazConsentAPIReady", syncAds, { once: true });
  document.addEventListener("zarazConsentChoicesUpdated", syncAds);
  syncAds();
})();
